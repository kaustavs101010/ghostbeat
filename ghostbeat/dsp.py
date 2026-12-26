"""Small signal helpers shared by the heartbeat and wake up code."""
import numpy as np
from scipy import signal

from .errors import GhostbeatError


def as_signal(x, fs, min_seconds=60.0, name="signal"):
    """Check a 1D recording and return it as float64 with no NaN or inf.

    Short gaps of NaN (lost samples) are filled by straight lines, so one
    dropout does not break the whole analysis.
    """
    if not np.isfinite(fs) or fs <= 0:
        raise GhostbeatError(f"The {name} has an invalid sampling rate ({fs}).")
    x = np.asarray(x, dtype=float).ravel()
    if x.size < min_seconds * fs:
        raise GhostbeatError(f"The {name} is too short: at least {min_seconds:.0f} seconds are needed.")
    bad = ~np.isfinite(x)
    if bad.all():
        raise GhostbeatError(f"The {name} has no valid samples.")
    if bad.any():
        idx = np.arange(x.size)
        x[bad] = np.interp(idx[bad], idx[~bad], x[~bad])
    return x


def is_flat(x):
    """True when a channel carries no signal (disconnected electrode)."""
    return float(np.std(x)) < 1e-9


def bandpass(x, fs, lo, hi, order=3):
    """Zero phase Butterworth band pass. hi is capped below the Nyquist rate."""
    hi = min(hi, 0.45 * fs)
    if lo >= hi:
        raise GhostbeatError(f"Sampling rate {fs:g} Hz is too low for a {lo} to {hi} Hz filter.")
    sos = signal.butter(order, [lo, hi], btype="band", fs=fs, output="sos")
    return signal.sosfiltfilt(sos, x)


def moving_average(x, n):
    """Centred running mean, same length as x.

    The window is capped at the signal length: numpy's "same" mode returns
    the longer of the two inputs, so a short tail window (the last few
    seconds of a night) used to come back too long and crash.
    """
    x = np.asarray(x, float)
    if x.size == 0:
        return x.copy()
    n = max(1, min(int(n), x.size))
    return np.convolve(x, np.ones(n) / n, mode="same")


def robust_spread(x):
    """Median absolute deviation, scaled to match a standard deviation."""
    m = np.median(x)
    return 1.4826 * float(np.median(np.abs(x - m)))
