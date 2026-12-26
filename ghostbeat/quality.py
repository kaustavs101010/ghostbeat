"""Recording health check and heart rhythm summary.

Two everyday uses beyond the heartbeat itself:
- channel_health: is each channel usable? (flat, clipped, mains hum, heart
  contamination). Useful before any EEG analysis.
- heart_rhythm: heart rate and heart rate variability from beats, for a
  wellness style night summary. Not a medical measurement.
"""
import numpy as np
from scipy import signal

from .dsp import as_signal, is_flat

STATUS_ORDER = ["flat", "clipped", "mains hum", "heart in signal", "good"]


def channel_health(x, fs, periodicity=None):
    """Plain checks on one channel. Returns a dict with a status word."""
    x = as_signal(x, fs, min_seconds=10, name="channel")
    out = {"flat": False, "clipped_share": 0.0, "mains_ratio": 0.0, "heart_rhythm": periodicity}
    if is_flat(x):
        out.update(flat=True, status="flat")
        return out
    lo, hi = np.min(x), np.max(x)
    out["clipped_share"] = float(np.mean((x <= lo + 1e-9) | (x >= hi - 1e-9)))
    if fs >= 130:  # mains hum at 50 or 60 Hz needs at least 120 Hz sampling to see
        f, p = signal.welch(x[: int(600 * fs)], fs=fs, nperseg=int(4 * fs))
        ratios = []
        for hz in (50, 60):
            peak = p[(f > hz - 1) & (f < hz + 1)].mean()
            side = p[((f > hz - 5) & (f < hz - 2)) | ((f > hz + 2) & (f < hz + 5))].mean() + 1e-20
            ratios.append(peak / side)
        out["mains_ratio"] = float(max(ratios))   # how far the hum stands above nearby frequencies
    if out["clipped_share"] > 0.01:
        out["status"] = "clipped"
    elif out["mains_ratio"] > 10.0:
        out["status"] = "mains hum"
    elif periodicity is not None and periodicity >= 0.12:
        out["status"] = "heart in signal"
    else:
        out["status"] = "good"
    return out


def heart_rhythm(beats, fs):
    """Heart rate and variability from beat positions (samples).

    RMSSD and SDNN use clean beat to beat intervals only (0.3 to 2 s and
    within 20% of their neighbours).
    """
    t = np.asarray(beats, float) / fs
    rr = np.diff(t)
    if len(rr) < 10:
        return {"beats": int(len(t)), "median_bpm": np.nan, "low_bpm": np.nan, "high_bpm": np.nan,
                "rmssd_ms": np.nan, "sdnn_ms": np.nan}
    ok = (rr > 0.3) & (rr < 2.0)
    med = signal.medfilt(rr, 5)
    ok &= np.abs(rr - med) < 0.2 * med
    good = rr[ok]
    succ = np.diff(rr)[ok[1:] & ok[:-1]]
    # 5 minute medians for low and high, so one odd beat can't set them
    blocks = [np.median(60 / rr[(t[1:] >= a) & (t[1:] < a + 300) & ok]) for a in np.arange(t[0], t[-1], 300)
              if np.sum((t[1:] >= a) & (t[1:] < a + 300) & ok) > 20]
    return {"beats": int(len(t)), "median_bpm": float(60 / np.median(good)) if len(good) else np.nan,
            "low_bpm": float(np.min(blocks)) if blocks else np.nan, "high_bpm": float(np.max(blocks)) if blocks else np.nan,
            "rmssd_ms": float(1000 * np.sqrt(np.mean(succ ** 2))) if len(succ) else np.nan,
            "sdnn_ms": float(1000 * np.std(good)) if len(good) > 1 else np.nan}
