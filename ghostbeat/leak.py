"""Heart leak meter: how much of the heart shows up in each EEG channel.

When a recording has a heart (ECG) channel, the true beat times are known.
Averaging every EEG channel around those beats cancels the brainwaves (they
are not locked to the heart) and leaves the heart's own blip. Its size,
compared with the channel's normal brainwave level, says how badly the
heart contaminates that channel.

This is the most reliable part of Ghostbeat on real lab nights: the blip is
plainly there on average even when it is too faint to catch beat by beat.
"""
import re

import numpy as np

from .dsp import as_signal, bandpass, is_flat

LEVELS = ((1.0, "strong"), (0.4, "clear"), (0.15, "slight"))  # blip size / brainwave level


def heart_leak(eeg, fs, beats, half_s=0.25, band=(1.0, 40.0)):
    """Average heart blip in one EEG channel.

    beats: R wave sample positions at this channel's rate.
    Returns blip size (peak to peak, in the channel's units, usually
    microvolts), the channel's typical level, their ratio, a beat by beat
    detectability score and a plain level word, plus the blip itself.
    """
    x = as_signal(eeg, fs, min_seconds=60, name="EEG channel")
    out = {"blip_p2p": np.nan, "background": np.nan, "leak_ratio": np.nan,
           "beat_detectability": np.nan, "level": "unknown", "beats_used": 0}
    if is_flat(x):
        out["level"] = "flat channel"
        return out, None
    f = bandpass(x, fs, *band)
    h = int(half_s * fs)
    b = np.asarray(beats, int)
    b = b[(b > h) & (b < len(f) - h)]
    if len(b) < 50:
        return out, None
    if len(b) > 20000:                     # plenty for a stable average
        b = b[np.linspace(0, len(b) - 1, 20000).astype(int)]
    seg = np.stack([f[q - h:q + h] for q in b])
    blip = np.median(seg, axis=0)
    blip = blip - np.median(blip)
    p2p = float(blip.max() - blip.min())
    background = float(np.median(np.std(seg, axis=1)))
    ratio = p2p / background if background > 0 else np.nan
    # How visible is a single beat? Project each beat onto the blip shape and
    # compare with random moments (d prime, 0 = invisible, 2 or more = easy).
    t = blip / (np.linalg.norm(blip) + 1e-12)
    rng = np.random.default_rng(0)
    rnd = rng.integers(h, len(f) - h, min(5000, 2 * len(b)))
    on = seg @ t
    off = np.stack([f[q - h:q + h] for q in rnd]) @ t
    spread = 1.4826 * np.median(np.abs(off - np.median(off))) + 1e-12
    dprime = float((np.median(on) - np.median(off)) / spread)
    level = next((word for lim, word in LEVELS if ratio >= lim), "none")
    out.update(blip_p2p=p2p, background=background, leak_ratio=float(ratio),
               beat_detectability=dprime, level=level, beats_used=int(len(b)))
    return out, blip


def is_referenced(label):
    """True for channels measured against an ear or mastoid (C4-A1, C4A1, C3-M2).

    These pick up much more of the heart than neighbour to neighbour
    channels (e.g. C4-P4), so they are tried first for the heartbeat.
    """
    s = re.sub(r"\s+", "", str(label)).upper()
    return bool(re.match(r"^(EEG)?[A-Z]{1,2}\d*Z?[-:]?(A1|A2|M1|M2)$", s))
