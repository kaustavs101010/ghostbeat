"""Tests for the fixes that came out of the first real data run."""
import os

import numpy as np
import pandas as pd
import pyedflib
import pytest

from ghostbeat import find_heartbeats_in_eeg, score_beats
from ghostbeat.heartbeat import beat_confidence, confident_beats, heart_rate_error
from ghostbeat.io import load_edf
from ghostbeat.pipeline import analyse_record, compare_groups
from ghostbeat.practice import FS, ecg_wave, pink_noise
from ghostbeat.quality import channel_health, heart_rhythm


def hard_night(leak, seed=3, sec=600):
    """EEG with sleep spindles and movement bursts, like the real CAP nights."""
    rng = np.random.default_rng(seed)
    n, t = sec * FS, np.arange(sec * FS) / FS
    beats = np.cumsum(1 + 0.03 * rng.standard_normal(900)); beats = beats[beats < sec - 1]
    ecg = ecg_wave(beats, n, rng) * 1000
    spindles = sum(np.exp(-0.5 * ((t - c) / 0.4) ** 2) * np.sin(2 * np.pi * 13 * t) * 40 for c in rng.uniform(0, sec, 60))
    eeg = 25 * pink_noise(n, rng) + spindles + leak * ecg
    for c in rng.uniform(0, sec, 8):
        i = int(c * FS); eeg[i:i + FS] += rng.standard_normal(FS) * 300
    return eeg, (beats * FS).astype(int)


def test_no_heart_means_no_confidence():
    eeg, _ = hard_night(0.0)
    found, _ = find_heartbeats_in_eeg(eeg, FS)
    assert beat_confidence(eeg, FS, found)["ok"].mean() == 0


def test_confident_beats_are_accurate():
    eeg, ref = hard_night(0.06)
    found, _ = find_heartbeats_in_eeg(eeg, FS)
    conf = beat_confidence(eeg, FS, found)
    assert conf["ok"].mean() > 0.2
    sb, sr = confident_beats(found, conf, FS), confident_beats(ref, conf, FS)
    s = score_beats(sb, sr, FS)
    assert s["sensitivity"] > 0.85 and s["precision"] > 0.85
    assert heart_rate_error(sb, sr, FS) < 2


def test_heart_rate_is_not_doubled_on_noise():
    """The old period finder picked the shortest lag on noise (about 120 to 150 bpm)."""
    from ghostbeat.heartbeat import _envelope, _local_period
    eeg, _ = hard_night(0.0)
    _, env = _envelope(eeg, FS)
    n = 30 * FS
    strengths = [_local_period(env[i:i + n], FS)[1] for i in range(0, len(env) - n, n)]
    assert np.median(strengths) < 0.1


def _rewrite(src, dst, rates, bad_dmin=False):
    """Copy a practice EDF with chosen sampling rates, optionally breaking a header field."""
    rec = load_edf(src)
    from scipy.signal import resample_poly
    chans = {}
    for lab, (x, fs) in rec.signals.items():
        r = rates.get(lab, int(fs))
        chans[lab] = (resample_poly(x, r, int(fs)) if r != fs else x, r)
    w = pyedflib.EdfWriter(dst, len(chans), file_type=pyedflib.FILETYPE_EDFPLUS)
    w.setSignalHeaders([{"label": l, "dimension": "uV", "sample_frequency": r, "physical_max": float(np.ceil(abs(x).max() * 1.1)),
                         "physical_min": -float(np.ceil(abs(x).max() * 1.1)), "digital_max": 32767, "digital_min": -32768}
                        for l, (x, r) in chans.items()])
    w.setStartdatetime(rec.start)
    w.writeSamples([x for x, _ in chans.values()])
    w.close()
    if bad_dmin:   # like CAP night ins1: a digital minimum pyedflib rejects
        with open(dst, "r+b") as fh:
            fh.seek(252)
            ns = int(fh.read(4))            # includes the EDF+ annotation channel
            fh.seek(256 + ns * (16 + 80 + 8 + 8 + 8))
            fh.write(b"bad     ")
    return dst


def test_mixed_sampling_rates_work(practice_dir, tmp_path):
    """Like CAP night n4: brain channels at 128 Hz, heart channel at 256 Hz."""
    src = os.path.join(practice_dir, "practice3.edf")
    dst = _rewrite(src, str(tmp_path / "mixed.edf"), {"C4-A1": 128, "O2-A1": 128, "Fp2-F4": 128})
    os.link(os.path.join(practice_dir, "practice3.txt"), str(tmp_path / "mixed.txt"))
    r = analyse_record(dst, str(tmp_path / "mixed.txt"))
    best = r.channels.iloc[0]
    assert best["fs"] == 128 and best["sensitivity"] > 0.85
    assert r.events["head_start_vs_brainwaves_s"].notna().sum() > 5


def test_broken_header_is_read_leniently(practice_dir, tmp_path):
    dst = _rewrite(os.path.join(practice_dir, "practice1.edf"), str(tmp_path / "bad.edf"), {}, bad_dmin=True)
    rec = load_edf(dst)
    assert "C4-A1" in rec.signals and rec.warnings
    assert len(rec.signals["C4-A1"][0]) == 12 * 60 * FS


def test_health_check_flags_problems():
    rng = np.random.default_rng(0)
    x = rng.standard_normal(FS * 60)
    assert channel_health(np.zeros(FS * 60), FS)["status"] == "flat"
    assert channel_health(np.clip(x * 5, -1, 1), FS)["status"] == "clipped"
    t = np.arange(FS * 60) / FS
    assert channel_health(x + 20 * np.sin(2 * np.pi * 50 * t), FS)["status"] == "mains hum"
    assert channel_health(x, FS, periodicity=0.5)["status"] == "heart in signal"
    assert channel_health(x, FS, periodicity=0.0)["status"] == "good"


def test_heart_rhythm_summary():
    beats = (np.cumsum(np.full(600, 1.0)) * FS).astype(int)
    r = heart_rhythm(beats, FS)
    assert r["median_bpm"] == pytest.approx(60, abs=0.5) and r["rmssd_ms"] < 1
    assert np.isnan(heart_rhythm([1, 2], FS)["median_bpm"])


def test_group_comparison():
    per = pd.DataFrame({"group": ["healthy"] * 4 + ["insomnia"] * 4, "heart_source": "real ECG",
                        "median_head_start_s": [1.0, 1.1, 0.9, 1.2, 3.0, 3.1, 2.9, 3.3]})
    c = compare_groups(per)
    assert c["plain"] == "clear difference" and c["nights_a"] == 4
    assert compare_groups(per.iloc[:5]) is None
