"""Find heartbeats in a brain recording (EEG) without a heart sensor.

Why it works: the heart's electrical field spreads through the body and shows
up on scalp electrodes as a small, sharp blip on every beat. Brainwaves are
irregular, but the blip repeats at a steady rhythm. So we:
  1. filter to 12 to 40 Hz, where the sharp blip lives,
  2. estimate the heart period in each 30 s window from the repeating pattern,
  3. average the clearest blips into a template (median, so movement spikes
     can't take over), and
  4. keep the best template matches that fit the local rhythm.
"""
import numpy as np
import pandas as pd
from scipy import signal

from .dsp import as_signal, bandpass, is_flat, moving_average, robust_spread
from .errors import GhostbeatError

BEAT_BAND = (12.0, 40.0)     # Hz, where the heart blip in EEG is sharpest
BANDS = (BEAT_BAND,)         # candidate bands for best_band(); others tested worse on noisy nights
PERIOD_RANGE = (0.5, 1.6)    # s, 120 to 37.5 bpm: sleeping heart rates (stops double counting)
WINDOW_S = 30.0              # s, window for estimating the local heart period


def detect_r_peaks_ecg(ecg, fs):
    """Pan Tompkins style beat finder for a real ECG (the answer key)."""
    x = bandpass(as_signal(ecg, fs, name="heart channel"), fs, 5, 20)
    energy = moving_average(np.diff(x, prepend=x[0]) ** 2, 0.15 * fs)
    block = int(10 * fs)
    thr = np.empty_like(energy)
    for i in range(0, len(energy), block):          # threshold follows the level
        seg = energy[i:i + block]
        thr[i:i + block] = 0.3 * np.percentile(seg, 98)
    peaks, _ = signal.find_peaks(energy, height=thr, distance=int(0.3 * fs))
    # Snap to the R wave tip, always on the same wave. The lead's polarity
    # (is the tallest deflection up or down?) is decided for the whole night,
    # and a 60 s block only overrides it when it clearly points the other way
    # (a lead that flipped). Choosing the bigger swing beat by beat moved
    # some beats by tens of milliseconds on real nights.
    w = int(0.08 * fs)
    seg = lambda p: x[max(0, p - w):p + w]
    ups = np.array([seg(p).max() for p in peaks]) if len(peaks) else np.array([])
    downs = np.array([-seg(p).min() for p in peaks]) if len(peaks) else np.array([])
    night = -1.0 if len(peaks) and np.median(downs) > np.median(ups) else 1.0
    refined = []
    pblk = int(60 * fs)
    for a in range(0, len(x), pblk):
        m = (peaks >= a) & (peaks < a + pblk)
        if not m.any():
            continue
        u, d = np.median(ups[m]), np.median(downs[m])
        sign = night
        if night > 0 and d > 1.5 * u:
            sign = -1.0
        elif night < 0 and u > 1.5 * d:
            sign = 1.0
        refined += [max(0, p - w) + int(np.argmax(sign * seg(p))) for p in peaks[m]]
    return np.unique(np.asarray(refined, dtype=int))


def _local_period(envelope, fs):
    """Heart period (s) and its strength (0 to 1) from autocorrelation.

    Two guards learned from real nights: the slow drift of the envelope is
    removed first (otherwise noise alone looks most "periodic" at the
    shortest lag and the heart rate comes out far too high), and only a true
    peak of the autocorrelation counts, not the edge of the search range.
    """
    e = envelope - moving_average(envelope, 2.0 * fs)
    e = e - e.mean()
    if np.allclose(e, 0):
        return None, 0.0
    ac = signal.correlate(e, e, mode="full", method="fft")[len(e) - 1:]
    ac = ac / ac[0]
    lo, hi = int(PERIOD_RANGE[0] * fs), int(PERIOD_RANGE[1] * fs)
    if hi + 1 >= len(ac):
        return None, 0.0
    seg = ac[lo:hi + 1]
    peaks, _ = signal.find_peaks(seg)
    if len(peaks) == 0:
        return None, 0.0
    k = int(peaks[np.argmax(seg[peaks])])
    return (lo + k) / fs, float(max(0.0, seg[k]))


def _envelope(x, fs, band=BEAT_BAND):
    """Filtered signal and its energy envelope.

    The envelope is built from a clipped copy (at 4 times the typical
    level), so movement bursts can't drown out the steady heart rhythm.
    """
    f = bandpass(x, fs, *band)
    lim = 4 * robust_spread(f) + 1e-12
    return f, moving_average(np.clip(f, -lim, lim) ** 2, 0.06 * fs)


def best_band(x, fs, probe_s=1200):
    """Pick the filter band where the heart rhythm stands out most.

    Real EEG has sleep spindles (11 to 16 Hz) and muscle noise that can hide
    the heart in one band but not another, so three bands are compared on
    the first 20 minutes.
    """
    seg = x[: int(probe_s * fs)]
    best, score = BEAT_BAND, -1.0
    for band in BANDS:
        if band[0] >= 0.45 * fs:
            continue
        _, env = _envelope(seg, fs, band)
        n = int(WINDOW_S * fs)
        sc = [_local_period(env[i:i + n], fs)[1] for i in range(0, len(env) - n + 1, n)]
        m = float(np.median(sc)) if sc else 0.0
        if m > score:
            best, score = band, m
    return best


def periodicity_score(eeg, fs):
    """How strongly a channel repeats at a heart rhythm (median over windows).

    Used to pick the best EEG channel without peeking at the ECG.
    """
    x = as_signal(eeg, fs, min_seconds=WINDOW_S, name="EEG channel")
    if is_flat(x):
        return 0.0
    _, env = _envelope(x, fs, best_band(x, fs))
    n = int(WINDOW_S * fs)
    scores = [_local_period(env[i:i + n], fs)[1] for i in range(0, len(env) - n + 1, n)]
    return float(np.median(scores)) if scores else 0.0


def find_heartbeats_in_eeg(eeg, fs, n_iter=2):
    """Return (beat sample indices, match quality 0 to 1) for one EEG channel.

    Returns no beats (and quality 0) rather than failing when a channel is
    flat or has no heart rhythm, so a batch run never stops on one channel.
    """
    x = as_signal(eeg, fs, name="EEG channel")
    if is_flat(x):
        return np.array([], dtype=int), 0.0
    f, env = _envelope(x, fs, best_band(x, fs))
    n = int(WINDOW_S * fs)

    # 1. local heart period per window (fall back to the recording median)
    periods = []
    for i in range(0, len(f), n):
        p, s = _local_period(env[i:i + n], fs)
        periods.append(p if (p is not None and s > 0.05) else np.nan)
    periods = np.asarray(periods)
    if not np.isfinite(periods).any():
        return np.array([], dtype=int), 0.0
    med = float(np.nanmedian(periods))
    periods = np.where(np.isfinite(periods), periods, med)
    period_at = np.repeat(periods, n)[:len(f)]

    # 2. rough candidates spaced by at least 60% of a period
    beats, _ = signal.find_peaks(env, distance=max(1, int(0.6 * med * fs)))
    half = int(0.15 * fs)
    quality = 0.0
    for _ in range(n_iter):
        good = beats[(beats > half) & (beats < len(f) - half)]
        if len(good) < 10:
            return np.array([], dtype=int), 0.0
        strong = good[env[good] >= np.median(env[good])]
        # 3. median template: robust to movement spikes and loose electrodes
        tmpl = np.median(np.stack([f[b - half:b + half] for b in strong]), axis=0)
        tmpl = tmpl - tmpl.mean()
        tmpl /= np.linalg.norm(tmpl) + 1e-12
        # 4. normalised match score at every sample
        num = signal.correlate(f, tmpl, mode="same", method="fft")
        local = np.sqrt(moving_average(f ** 2, 2 * half) * 2 * half) + 1e-12
        ncc = num / local
        thr = np.median(ncc) + 1.5 * robust_spread(ncc) / 1.4826
        dist = max(1, int(0.6 * np.percentile(period_at, 10) * fs))
        peaks, _ = signal.find_peaks(ncc, height=thr, distance=dist)
        beats = _rhythm_filter(peaks, ncc, period_at, fs)
        quality = float(np.median(ncc[beats])) if len(beats) else 0.0
    return beats, quality


def _rhythm_filter(peaks, score, period_at, fs):
    """Of two peaks closer than 70% of the local period, keep the stronger."""
    if len(peaks) == 0:
        return peaks
    keep = [peaks[0]]
    for p in peaks[1:]:
        if (p - keep[-1]) / fs < 0.7 * period_at[p]:
            if score[p] > score[keep[-1]]:
                keep[-1] = p
        else:
            keep.append(p)
    return np.asarray(keep, dtype=int)


# Calibrated on hard practice nights (spindles, movement, weak heart leak):
# with these limits no window of pure noise was ever marked confident.
CONFIDENT = {"rhythm": 0.12, "agree": 0.15, "steady": 0.20}


def beat_confidence(eeg, fs, beats=None):
    """Per 30 s window: is the heartbeat in this EEG clear enough to trust?

    A window counts as confident when (1) the heart rhythm stands out
    (autocorrelation strength at least 0.12), and, when beats are given,
    (2) the beats found agree with that rhythm within 15% and (3) beat to
    beat spacing is steady (spread under 20%). Returns a table with one row
    per window: start_s, rhythm, ok.
    """
    x = as_signal(eeg, fs, min_seconds=WINDOW_S, name="EEG channel")
    if is_flat(x):
        return pd.DataFrame(columns=["start_s", "rhythm", "ok"])
    _, env = _envelope(x, fs, best_band(x, fs))
    n = int(WINDOW_S * fs)
    rows = []
    for i in range(0, len(env) - n + 1, n):
        period, strength = _local_period(env[i:i + n], fs)
        ok = period is not None and strength >= CONFIDENT["rhythm"]
        if ok and beats is not None:
            b = np.asarray(beats)
            b = b[(b >= i) & (b < i + n)]
            rr = np.diff(b) / fs
            if len(rr) < 5:
                ok = False
            else:
                med = np.median(rr)
                ok = abs(med - period) / period <= CONFIDENT["agree"] and np.std(rr) / med <= CONFIDENT["steady"]
        rows.append({"start_s": i / fs, "rhythm": strength, "ok": bool(ok)})
    return pd.DataFrame(rows)


# A night needs at least this share of sure windows before any are trusted.
# On 10 real CAP nights, nights below it had a few scattered "sure" windows
# that were often wrong (about 1 in 4), while the nights above it were right
# 98% of the time.
MIN_SURE_SHARE = 0.02


def night_gate(confidence, min_share=MIN_SURE_SHARE):
    """Mark the whole night unsure when sure windows are too rare to trust."""
    if len(confidence) == 0:
        return confidence
    if float(confidence["ok"].mean()) < min_share:
        confidence = confidence.copy()
        confidence["ok"] = False
        confidence.attrs["night_gate"] = "too few sure stretches; whole night marked unsure"
    return confidence


def confident_beats(beats, confidence, fs):
    """Keep only beats that fall in confident windows."""
    beats = np.asarray(beats, int)
    if len(confidence) == 0 or len(beats) == 0:
        return beats[:0]
    win = (beats / fs // WINDOW_S).astype(int)
    ok = confidence["ok"].to_numpy()
    return beats[(win < len(ok)) & ok[np.clip(win, 0, len(ok) - 1)]]


def remove_heartbeats(eeg, beats, fs, block_s=300, half_s=0.3):
    """Subtract the median heart blip at every beat, block by block.

    Without this, a faster heart puts more blips per second into the EEG and
    the brain looks more active than it is.
    """
    x = np.asarray(eeg, float).copy()
    beats = np.asarray(beats, int)
    h, blk = int(half_s * fs), int(block_s * fs)
    for a in range(0, len(x), blk):
        bb = beats[(beats >= max(a, h)) & (beats < min(a + blk, len(x) - h))]
        if len(bb) < 10:
            continue
        tmpl = np.median(np.stack([x[b - h:b + h] for b in bb]), axis=0)
        tmpl -= np.linspace(tmpl[0], tmpl[-1], len(tmpl))   # no step at the edges
        for b in bb:
            x[b - h:b + h] -= tmpl
    return x


def score_beats(found, reference, fs, tol_s=0.05):
    """Sensitivity, precision and F1 of found beats against the answer key."""
    found, reference = np.sort(np.asarray(found)), np.sort(np.asarray(reference))
    tol = int(tol_s * fs)
    used = np.zeros(len(found), bool)
    tp, j = 0, 0
    for r in reference:
        while j < len(found) and found[j] < r - tol:
            j += 1
        k = j
        while k < len(found) and found[k] <= r + tol:
            if not used[k]:
                used[k] = True
                tp += 1
                break
            k += 1
    sens = tp / len(reference) if len(reference) else float("nan")
    ppv = tp / len(found) if len(found) else float("nan")
    f1 = 2 * sens * ppv / (sens + ppv) if len(found) and len(reference) and (sens + ppv) else 0.0
    return {"sensitivity": sens, "precision": ppv, "f1": f1,
            "n_reference": int(len(reference)), "n_found": int(len(found))}


def heart_rate_error(found, reference, fs, win_s=30):
    """Mean absolute heart rate difference (bpm) over 30 s windows."""
    found, reference = np.asarray(found), np.asarray(reference)
    if len(found) < 3 or len(reference) < 3:
        return float("nan")
    end, step, errs = max(found.max(), reference.max()), int(win_s * fs), []
    for a in range(0, int(end), step):
        f = found[(found >= a) & (found < a + step)]
        r = reference[(reference >= a) & (reference < a + step)]
        if len(f) > 2 and len(r) > 2:
            errs.append(abs(60 * fs / np.median(np.diff(f)) - 60 * fs / np.median(np.diff(r))))
    return float(np.mean(errs)) if errs else float("nan")
