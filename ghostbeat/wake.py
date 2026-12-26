"""Does the heart wake up before the brain?

For every moment the brain wakes (an expert marked arousal or awakening),
line up heart rate and brain activity and find when each starts rising.

Head start = brain onset minus heart onset (seconds). Positive means the
heart moved first.
"""
import numpy as np
import pandas as pd
from scipy import signal

from .dsp import bandpass

SLEEP_STAGES = {"S1", "S2", "S3", "S4", "R"}


def wake_events(labels, kind="arousal", min_gap=30.0):
    """Times (s) the brain wakes, from a labels table (see io.read_cap_labels).

    kind="arousal": brief arousals (CAP phases A2 and A3)
    kind="awakening": a sleep stage followed by a wake stage
    Events within min_gap seconds of the previous one are dropped, so every
    event has a quiet lead up to measure against.
    """
    if kind not in ("arousal", "awakening"):
        raise ValueError("kind must be 'arousal' or 'awakening'")
    if kind == "arousal":
        ev = labels.loc[labels["event"].isin(["MCAP-A2", "MCAP-A3"]), "onset"].to_numpy(float)
    else:
        st = labels[labels["event"].str.startswith("SLEEP-")].reset_index(drop=True)
        stage = st["event"].str.replace("SLEEP-", "", regex=False).replace({"S0": "W", "REM": "R"})
        ev = np.array([st.loc[i, "onset"] for i in range(1, len(st))
                       if stage[i] == "W" and stage[i - 1] in SLEEP_STAGES], float)
    keep, last = [], -np.inf
    for t in np.sort(ev):
        if t - last >= min_gap:
            keep.append(t)
        last = t
    return np.asarray(keep)


def heart_rate_curve(beats, fs, out_fs=4.0):
    """Beats per minute on an even time grid, with impossible beats removed.

    Each interval is timed at its middle, not its end, so the curve does not
    lag the heart by half a beat.
    """
    t = np.asarray(beats, float) / fs
    if len(t) < 8:
        return np.array([]), np.array([])
    rr, mid = np.diff(t), (t[1:] + t[:-1]) / 2
    ok = (rr > 0.3) & (rr < 2.0)
    med = signal.medfilt(rr, 7)
    ok &= np.abs(rr - med) < 0.25 * med
    if ok.sum() < 4:
        return np.array([]), np.array([])
    grid = np.arange(mid[ok][0], mid[ok][-1], 1 / out_fs)
    return grid, np.interp(grid, mid[ok], 60.0 / rr[ok])


def brain_activity_curve(eeg, fs, out_fs=4.0, band=(8, 30)):
    """Log power of faster brainwaves (alpha and beta), which rise on waking."""
    x = bandpass(np.asarray(eeg, float), fs, *band)
    p = np.convolve(x ** 2, np.ones(int(fs)) / int(fs), mode="same")
    step = max(1, int(fs / out_fs))
    return np.arange(0, len(p), step) / fs, np.log10(p[::step] + 1e-12)


def onset_time(grid, curve, t0, base=(-30, -10), search=(-15, 10), k=3.0, min_rise=None):
    """When does a curve start climbing toward its peak just after t0?

    Level = baseline + the larger of 3 times the baseline wobble and 20% of
    the rise. Onset = first moment above that level that stays above for
    1 second. The same rule for heart and brain keeps the comparison fair.
    Returns seconds relative to t0, or None when there is no clear rise.
    """
    if grid is None or len(grid) < 2:
        return None
    rel = grid - t0
    b = (rel >= base[0]) & (rel < base[1])
    s = (rel >= search[0]) & (rel <= search[1])
    if b.sum() < 8 or s.sum() < 8:
        return None
    mu, sd = curve[b].mean(), curve[b].std()
    idx = np.where(s)[0]
    after = idx[rel[idx] >= 0]
    if len(after) == 0:
        return None
    peak = after[np.argmax(curve[after])]
    rise = curve[peak] - mu
    if rise <= max(k * sd, min_rise or 0):
        return None
    level = mu + max(k * sd, 0.2 * rise)
    hold = max(1, int(round(1.0 / np.median(np.diff(grid)))))
    for i in range(idx[0], peak + 1):
        if np.all(curve[i:i + hold] > level):
            if i == idx[0]:
                return None            # already high: the lead up was not quiet
            y0, y1 = curve[i - 1], curve[i]
            frac = (level - y0) / (y1 - y0) if y1 != y0 else 0.0
            return float(rel[i - 1] + frac * (rel[i] - rel[i - 1]))
    return None


def head_starts(events, hr_grid, hr, br_grid=None, br=None):
    """Table of heart onset, brain onset and head start for every event."""
    rows = []
    for t0 in events:
        heart = onset_time(hr_grid, hr, t0, min_rise=3.0)    # at least 3 bpm
        brain = onset_time(br_grid, br, t0) if br is not None else None
        rows.append({
            "event_time_s": float(t0), "heart_onset_s": heart, "brain_onset_s": brain,
            "head_start_vs_label_s": None if heart is None else -heart,
            "head_start_vs_brainwaves_s": None if heart is None or brain is None else brain - heart,
        })
    return pd.DataFrame(rows, columns=["event_time_s", "heart_onset_s", "brain_onset_s",
                                       "head_start_vs_label_s", "head_start_vs_brainwaves_s"])


def event_average(grid, curve, events, span=(-30, 20), out_fs=4.0):
    """Average change from baseline, lined up on every event."""
    rel_t = np.arange(span[0], span[1], 1 / out_fs)
    stack = []
    if grid is not None and len(grid) > 1:
        for t0 in events:
            seg = np.interp(t0 + rel_t, grid, curve, left=np.nan, right=np.nan)
            if np.isfinite(seg).all():
                stack.append(seg - seg[(rel_t >= -30) & (rel_t < -10)].mean())
    return rel_t, (np.mean(stack, axis=0) if stack else None), len(stack)


def bootstrap_median(values, n=2000, seed=0):
    """Median with a 95% bootstrap interval. NaN when there is nothing to use."""
    x = np.asarray([v for v in values if v is not None and np.isfinite(v)], float)
    if len(x) == 0:
        return float("nan"), float("nan"), float("nan")
    meds = np.median(np.random.default_rng(seed).choice(x, (n, len(x))), axis=1)
    return float(np.median(x)), float(np.percentile(meds, 2.5)), float(np.percentile(meds, 97.5))


def curve_onset(rel_t, curve, frac=0.2, base=(-30, -10), search=(-10, 10), hold_s=1.0):
    """When an averaged curve first rises past frac of its peak rise.

    The peak is looked for between 0 and search[1] seconds; the onset is
    the first time from search[0] on that the curve stays above
    baseline + frac * rise for hold_s. Relative to the peak, so heart rate
    (bpm) and brain activity (log power) are judged by the same rule.
    """
    rel_t, curve = np.asarray(rel_t, float), np.asarray(curve, float)
    b = (rel_t >= base[0]) & (rel_t < base[1])
    after = np.where((rel_t >= 0) & (rel_t <= search[1]))[0]
    if b.sum() < 4 or len(after) == 0:
        return None
    mu = curve[b].mean()
    peak = after[np.argmax(curve[after])]
    rise = curve[peak] - mu
    if not np.isfinite(rise) or rise <= 0:
        return None
    level = mu + frac * rise
    hold = max(1, int(round(hold_s / np.median(np.diff(rel_t)))))
    for i in np.where(rel_t >= search[0])[0]:
        if i > peak:
            break
        if np.all(curve[i:i + hold] > level):
            if i == 0:
                return None
            y0, y1 = curve[i - 1], curve[i]
            fr = (level - y0) / (y1 - y0) if y1 != y0 else 0.0
            return float(rel_t[i - 1] + fr * (rel_t[i] - rel_t[i - 1]))
    return None


def average_head_start(rel_t, heart_curves, brain_curves, n_boot=2000, seed=0):
    """Heart and brain onsets from night averaged curves, with 95% intervals.

    One averaged curve per night goes in (so a night with many wake ups
    can't outvote the others). Nights are resampled together, keeping each
    night's heart and brain curves paired. Returns a dict, or None when
    fewer than 3 nights have both curves.
    """
    pairs = [(h, b) for h, b in zip(heart_curves, brain_curves) if h is not None and b is not None]
    if len(pairs) < 3:
        return None
    H, B = np.array([p[0] for p in pairs]), np.array([p[1] for p in pairs])

    def onsets(idx):
        h = curve_onset(rel_t, H[idx].mean(0))
        b = curve_onset(rel_t, B[idx].mean(0))
        return h, b, (None if h is None or b is None else b - h)

    h0, b0, d0 = onsets(np.arange(len(H)))
    rng = np.random.default_rng(seed)
    boots = [onsets(rng.integers(0, len(H), len(H))) for _ in range(n_boot)]

    def ci(k):
        v = np.array([x[k] for x in boots if x[k] is not None], float)
        return (float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))) if len(v) > n_boot // 2 else (np.nan, np.nan)
    (hl, hh), (bl, bh), (dl, dh) = ci(0), ci(1), ci(2)
    nan = lambda v: np.nan if v is None else v
    return {"nights": len(H), "heart_onset_s": nan(h0), "heart_ci_low": hl, "heart_ci_high": hh,
            "brain_onset_s": nan(b0), "brain_ci_low": bl, "brain_ci_high": bh,
            "head_start_s": nan(d0), "head_start_ci_low": dl, "head_start_ci_high": dh}
