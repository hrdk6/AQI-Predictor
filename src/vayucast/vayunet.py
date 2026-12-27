"""VayuNet: PyTorch Multi-Scale Spatio-Temporal Deep Learning Forecaster for India AQI.

Architecture:
    - Temporal branch: 14-day multivariate causal sequence (pollutants, meteorology,
      spatial neighbor & upwind signals, Diwali/cyclical calendar, explicit missingness masks)
      -> Multi-scale Conv1d (k=3, d=1 & d=2) -> LayerNorm + GELU -> GRU -> Additive Temporal Attention
    - Context branch: Learned City & Air-shed embeddings + current tabular snapshot
      -> Gated Residual Network (GRN)
    - Multi-horizon residual head: Predicts delta relative to anchor day AQI (aqi_t0)
      simultaneously for t+1, t+3, and t+7 across mean (Huber) and quantiles (q=0.1, 0.5, 0.9)!
"""

from __future__ import annotations

from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from torch.utils.data import DataLoader, TensorDataset


class GatedResidualNetwork(nn.Module):
    def __init__(self, in_dim: int, hidden_dim: int, out_dim: int, dropout: float = 0.15):
        super().__init__()
        self.fc1 = nn.Linear(in_dim, hidden_dim)
        self.act = nn.GELU()
        self.drop = nn.Dropout(dropout)
        self.fc2 = nn.Linear(hidden_dim, out_dim * 2)  # GLU gating
        self.skip = nn.Linear(in_dim, out_dim) if in_dim != out_dim else nn.Identity()
        self.norm = nn.LayerNorm(out_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = self.drop(self.act(self.fc1(x)))
        a, b = self.fc2(h).chunk(2, dim=-1)
        gated = a * torch.sigmoid(b)
        return self.norm(self.skip(x) + gated)


class VayuNet(nn.Module):
    def __init__(
        self,
        seq_features: int,
        ctx_features: int,
        n_cities: int,
        n_airsheds: int,
        n_horizons: int = 3,
        hidden_dim: int = 96,
        dropout: float = 0.15,
    ):
        super().__init__()
        self.n_horizons = n_horizons
        self.city_emb = nn.Embedding(n_cities + 1, 16)
        self.airshed_emb = nn.Embedding(n_airsheds + 1, 6)

        # Multi-scale temporal convolutions (capture 3-day weather fronts + 5-day synoptic waves)
        self.conv_local = nn.Conv1d(seq_features, 48, kernel_size=3, padding=1, dilation=1)
        self.conv_wide = nn.Conv1d(seq_features, 48, kernel_size=3, padding=2, dilation=2)
        self.conv_norm = nn.LayerNorm(96)
        self.conv_act = nn.GELU()
        self.conv_drop = nn.Dropout(dropout)

        self.gru = nn.GRU(
            input_size=96,
            hidden_size=hidden_dim,
            num_layers=1,
            batch_first=True,
        )
        # Temporal attention pooling
        self.attn_w = nn.Linear(hidden_dim, 1)

        # Context branch
        ctx_in = ctx_features + 16 + 6
        self.ctx_grn = GatedResidualNetwork(ctx_in, hidden_dim, hidden_dim, dropout=dropout)

        # Fusion & multi-horizon delta head (outputs: point + 3 quantiles = 4 per horizon)
        self.fusion = GatedResidualNetwork(hidden_dim * 3, hidden_dim * 2, hidden_dim, dropout=dropout)
        self.head = nn.Linear(hidden_dim, n_horizons * 4)

    def forward(
        self,
        x_seq: torch.Tensor,
        x_ctx: torch.Tensor,
        city_idx: torch.Tensor,
        airshed_idx: torch.Tensor,
        anchor_aqi: torch.Tensor,
    ) -> Tuple[torch.Tensor, torch.Tensor]:
        # x_seq: (B, L, F)
        xt = x_seq.transpose(1, 2)  # (B, F, L)
        c1 = self.conv_local(xt)
        c2 = self.conv_wide(xt)
        c = torch.cat([c1, c2], dim=1).transpose(1, 2)  # (B, L, 96)
        c = self.conv_drop(self.conv_act(self.conv_norm(c)))

        gru_out, h_last = self.gru(c)  # (B, L, H), (1, B, H)
        scores = self.attn_w(gru_out).squeeze(-1)  # (B, L)
        weights = torch.softmax(scores, dim=-1).unsqueeze(-1)
        t_attn = (gru_out * weights).sum(dim=1)  # (B, H)
        t_last = h_last[-1]

        emb_c = self.city_emb(city_idx)
        emb_a = self.airshed_emb(airshed_idx)
        ctx_h = self.ctx_grn(torch.cat([x_ctx, emb_c, emb_a], dim=-1))

        fused = self.fusion(torch.cat([t_last, t_attn, ctx_h], dim=-1))
        raw = self.head(fused).view(-1, self.n_horizons, 4)
        # Residual learning around today's anchor AQI!
        base = anchor_aqi.unsqueeze(1)  # (B, 1)
        point = base + raw[:, :, 0]
        quantiles = base.unsqueeze(-1) + raw[:, :, 1:4]
        return point, quantiles


def build_sequence_tensors(
    feat_df: pd.DataFrame,
    seq_cols: List[str],
    ctx_cols: List[str],
    seq_len: int = 14,
    horizons: List[int] = [1, 3, 7],
    train_end: str = "2024-12-31",
    val_start: str = "2025-01-01",
    val_end: str = "2025-12-31",
    test_start: str = "2026-01-01",
) -> Dict:
    """Fast vectorized causal sequence builder (zero future leakage!).

    Builds dense city-calendar arrays once, normalizes using TRAIN-only statistics,
    and gathers 14-day trailing sequences [t-13..t] purely by NumPy integer indexing!
    """
    city_vocab = {c: i for i, c in enumerate(sorted(feat_df["city_key"].unique()))}
    airshed_vocab = {a: i for i, a in enumerate(sorted(feat_df["airshed"].unique()))}

    # Global dense date index
    all_dates = pd.date_range(feat_df["date"].min(), feat_df["date"].max(), freq="D")
    n_t = len(all_dates)
    n_c = len(city_vocab)
    date_to_idx = pd.Series(np.arange(n_t), index=all_dates)

    # Fit scalers strictly on TRAIN rows
    tr_mask = feat_df["date"] <= pd.Timestamp(train_end)
    seq_means = np.zeros(len(seq_cols), dtype=np.float32)
    seq_stds = np.ones(len(seq_cols), dtype=np.float32)
    for j, col in enumerate(seq_cols):
        vals = feat_df.loc[tr_mask, col].to_numpy(dtype=np.float64)
        vals = vals[np.isfinite(vals)]
        if len(vals) > 0:
            seq_means[j] = float(vals.mean())
            seq_stds[j] = float(max(vals.std(), 1e-4))

    ctx_means = np.zeros(len(ctx_cols), dtype=np.float32)
    ctx_stds = np.ones(len(ctx_cols), dtype=np.float32)
    for j, col in enumerate(ctx_cols):
        vals = feat_df.loc[tr_mask, col].to_numpy(dtype=np.float64)
        vals = vals[np.isfinite(vals)]
        if len(vals) > 0:
            ctx_means[j] = float(vals.mean())
            ctx_stds[j] = float(max(vals.std(), 1e-4))

    # Populate dense grid (C, T, F) — float32 stays tiny (~150 MB for 327 x 3622 x 32!)
    n_f = len(seq_cols)
    grid_vals = np.full((n_c, n_t, n_f), np.nan, dtype=np.float32)
    c_idx_all = feat_df["city_key"].map(city_vocab).to_numpy(dtype=np.int32)
    t_idx_all = date_to_idx.loc[feat_df["date"]].to_numpy(dtype=np.int32)
    raw_seq = feat_df[seq_cols].to_numpy(dtype=np.float32)
    grid_vals[c_idx_all, t_idx_all, :] = raw_seq

    # Availability mask for key channels (gives model exact sensor missingness signal!)
    obs_mask = np.isfinite(grid_vals).astype(np.float32)
    # Standardize & fill NaN with 0 (mean)
    norm_grid = (grid_vals - seq_means[None, None, :]) / seq_stds[None, None, :]
    norm_grid = np.where(np.isfinite(norm_grid), np.clip(norm_grid, -8.0, 8.0), 0.0).astype(np.float32)

    # Concatenate key observation flags (compact subset: aqi, pm25, pm10, wind_speed, temp_c, nbr_aqi_idw)
    mask_channels = [i for i, col in enumerate(seq_cols) if col in {"aqi_t0", "pm25", "pm10", "wind_speed", "temp_c", "nbr_aqi_idw"}]
    full_grid = np.concatenate([norm_grid, obs_mask[:, :, mask_channels]], axis=2)

    # Prepare context matrix
    raw_ctx = feat_df[ctx_cols].to_numpy(dtype=np.float32)
    norm_ctx = (raw_ctx - ctx_means[None, :]) / ctx_stds[None, :]
    norm_ctx = np.where(np.isfinite(norm_ctx), np.clip(norm_ctx, -8.0, 8.0), 0.0).astype(np.float32)

    # Valid rows with sufficient history & all/any targets
    targets = np.column_stack([feat_df[f"target_h{h}"].to_numpy(dtype=np.float32) for h in horizons])
    target_mask = np.isfinite(targets).astype(np.float32)
    targets_clean = np.where(np.isfinite(targets), targets, 0.0).astype(np.float32)
    anchor = feat_df["aqi_t0"].to_numpy(dtype=np.float32)
    as_idx_all = feat_df["airshed"].map(airshed_vocab).to_numpy(dtype=np.int32)
    dates = feat_df["date"]

    # Pad left by seq_len - 1 so early timestamps still work cleanly
    pad = seq_len - 1
    full_grid_pad = np.pad(full_grid, ((0, 0), (pad, 0), (0, 0)), mode="constant", constant_values=0.0)
    # Build index offsets for trailing window [t-seq_len+1 .. t] in padded coords: [t .. t+seq_len-1]
    offsets = np.arange(seq_len, dtype=np.int32)

    def _slice_split(row_mask: np.ndarray, require_any_target: bool = True) -> Dict:
        m = row_mask & (target_mask.sum(axis=1) > 0 if require_any_target else True)
        idxs = np.where(m)[0]
        return {
            "row_idx": idxs,
            "c_idx": c_idx_all[idxs],
            "t_idx": t_idx_all[idxs],
            "ctx": norm_ctx[idxs],
            "airshed_idx": as_idx_all[idxs],
            "anchor": anchor[idxs],
            "y": targets_clean[idxs],
            "y_mask": target_mask[idxs],
        }

    return {
        "grid_pad": full_grid_pad,
        "offsets": offsets,
        "seq_dim": int(full_grid_pad.shape[2]),
        "ctx_dim": int(norm_ctx.shape[1]),
        "city_vocab": city_vocab,
        "airshed_vocab": airshed_vocab,
        "seq_cols": seq_cols,
        "ctx_cols": ctx_cols,
        "seq_means": seq_means,
        "seq_stds": seq_stds,
        "ctx_means": ctx_means,
        "ctx_stds": ctx_stds,
        "mask_channels": mask_channels,
        "seq_len": seq_len,
        "train": _slice_split((dates <= pd.Timestamp(train_end)).to_numpy()),
        "val": _slice_split(((dates >= pd.Timestamp(val_start)) & (dates <= pd.Timestamp(val_end))).to_numpy()),
        "test": _slice_split((dates >= pd.Timestamp(test_start)).to_numpy()),
    }


def _multi_horizon_loss(
    point: torch.Tensor,
    quantiles: torch.Tensor,
    y: torch.Tensor,
    y_mask: torch.Tensor,
) -> torch.Tensor:
    """Masked Huber loss on point head + pinball loss on q=[0.1, 0.5, 0.9]."""
    # Scale targets internally by 1/100 for stable gradient magnitudes
    diff = (point - y) / 100.0
    huber = torch.where(torch.abs(diff) < 0.25, 0.5 * (diff**2) / 0.25, torch.abs(diff) - 0.125)
    loss_pt = (huber * y_mask).sum() / (y_mask.sum() + 1e-6)

    qs = torch.tensor([0.10, 0.50, 0.90], device=point.device).view(1, 1, 3)
    err = (y.unsqueeze(-1) - quantiles) / 100.0
    pinball = torch.maximum(qs * err, (qs - 1.0) * err)
    loss_q = (pinball * y_mask.unsqueeze(-1)).sum() / (y_mask.sum() * 3.0 + 1e-6)
    return loss_pt + 0.65 * loss_q


def train_vayunet(
    bundle: Dict,
    epochs: int = 8,
    batch_size: int = 1024,
    lr: float = 1.8e-3,
    seed: int = 42,
    save_path=None,
    hidden_dim: int = 64,
) -> Tuple[VayuNet, Dict[str, np.ndarray], Dict[str, np.ndarray], Dict]:
    """Train VayuNet on CPU with fast on-the-fly sequence gathering & cosine LR schedule."""
    torch.manual_seed(seed)
    np.random.seed(seed)
    torch.set_num_threads(4)

    grid_pad = bundle["grid_pad"]
    offsets = bundle["offsets"]

    model = VayuNet(
        seq_features=bundle["seq_dim"],
        ctx_features=bundle["ctx_dim"],
        n_cities=len(bundle["city_vocab"]),
        n_airsheds=len(bundle["airshed_vocab"]),
        n_horizons=3,
        hidden_dim=hidden_dim,
        dropout=0.15,
    )
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=2e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs, eta_min=1e-4)

    def _gather_batch(split: Dict, b_idx: np.ndarray):
        c = split["c_idx"][b_idx]
        t = split["t_idx"][b_idx]
        # Advanced indexing: (B, L, F)
        x_seq = grid_pad[c[:, None], t[:, None] + offsets[None, :], :]
        return (
            torch.from_numpy(x_seq),
            torch.from_numpy(split["ctx"][b_idx]),
            torch.from_numpy(c).long(),
            torch.from_numpy(split["airshed_idx"][b_idx]).long(),
            torch.from_numpy(split["anchor"][b_idx]),
            torch.from_numpy(split["y"][b_idx]),
            torch.from_numpy(split["y_mask"][b_idx]),
        )

    @torch.no_grad()
    def _predict_split(split: Dict) -> Tuple[np.ndarray, np.ndarray]:
        model.eval()
        n = len(split["row_idx"])
        pts = np.zeros((n, 3), dtype=np.float32)
        qts = np.zeros((n, 3, 3), dtype=np.float32)
        for s in range(0, n, 2048):
            e = min(s + 2048, n)
            b_idx = np.arange(s, e)
            x_seq, x_ctx, c, a, anc, _, _ = _gather_batch(split, b_idx)
            p, q = model(x_seq, x_ctx, c, a, anc)
            pts[s:e] = np.clip(p.numpy(), 0.0, 500.0)
            qts[s:e] = np.clip(q.numpy(), 0.0, 500.0)
        return pts, qts

    tr = bundle["train"]
    va = bundle["val"]
    te = bundle["test"]
    n_tr = len(tr["row_idx"])
    rng = np.random.default_rng(seed)

    best_val_mae = float("inf")
    best_state = None
    history = []

    print(f"Training VayuNet (PyTorch): {n_tr:,} train, {len(va['row_idx']):,} val, seq_dim={bundle['seq_dim']}, ctx_dim={bundle['ctx_dim']}")
    for ep in range(1, epochs + 1):
        model.train()
        perm = rng.permutation(n_tr)
        # Keep epochs fast & balanced (~180-300 batches/epoch across all 2017-2024 data!)
        tr_loss_sum = 0.0
        n_batches = 0
        for s in range(0, n_tr, batch_size):
            b_idx = perm[s : s + batch_size]
            if len(b_idx) < 32:
                continue
            x_seq, x_ctx, c, a, anc, y, ym = _gather_batch(tr, b_idx)
            optimizer.zero_grad(set_to_none=True)
            p, q = model(x_seq, x_ctx, c, a, anc)
            loss = _multi_horizon_loss(p, q, y, ym)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            optimizer.step()
            tr_loss_sum += float(loss.item())
            n_batches += 1
        scheduler.step()

        vp, _ = _predict_split(va)
        v_mask = va["y_mask"] > 0.5
        val_maes = [float(np.abs(vp[v_mask[:, h], h] - va["y"][v_mask[:, h], h]).mean()) for h in range(3)]
        val_avg = float(np.mean(val_maes))
        history.append({"epoch": ep, "train_loss": round(tr_loss_sum / max(1, n_batches), 4), "val_mae_h1": round(val_maes[0], 3), "val_mae_h3": round(val_maes[1], 3), "val_mae_h7": round(val_maes[2], 3)})
        print(f"  [VayuNet ep {ep:02d}/{epochs}] loss={tr_loss_sum/max(1,n_batches):.4f} | val MAE h1={val_maes[0]:.2f}, h3={val_maes[1]:.2f}, h7={val_maes[2]:.2f}")
        if val_avg < best_val_mae:
            best_val_mae = val_avg
            best_state = {k: v.cpu().clone() for k, v in model.state_dict().items()}

    if best_state is not None:
        model.load_state_dict(best_state)

    if save_path is not None:
        torch.save(
            {
                "state_dict": model.state_dict(),
                "config": {
                    "seq_features": bundle["seq_dim"],
                    "ctx_features": bundle["ctx_dim"],
                    "n_cities": len(bundle["city_vocab"]),
                    "n_airsheds": len(bundle["airshed_vocab"]),
                    "n_horizons": 3,
                    "hidden_dim": hidden_dim,
                    "dropout": 0.15,
                    "seq_len": bundle["seq_len"],
                },
                "city_vocab": bundle["city_vocab"],
                "airshed_vocab": bundle["airshed_vocab"],
                "seq_cols": bundle["seq_cols"],
                "ctx_cols": bundle["ctx_cols"],
                "seq_means": bundle["seq_means"],
                "seq_stds": bundle["seq_stds"],
                "ctx_means": bundle["ctx_means"],
                "ctx_stds": bundle["ctx_stds"],
                "mask_channels": bundle["mask_channels"],
                "history": history,
            },
            save_path,
        )

    val_pt, val_q = _predict_split(va)
    test_pt, test_q = _predict_split(te)
    return (
        model,
        {"point": val_pt, "quantiles": val_q, "row_idx": va["row_idx"]},
        {"point": test_pt, "quantiles": test_q, "row_idx": te["row_idx"]},
        {"history": history, "best_val_avg_mae": round(best_val_mae, 3)},
    )
