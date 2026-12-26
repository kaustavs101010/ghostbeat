"""Round four: fixes found on real CAP nights, the heart leak meter and
night averaged timing."""
import numpy as np
import pandas as pd

from ghostbeat.dsp import moving_average
from ghostbeat.heartbeat import (MIN_SURE_SHARE, beat_confidence, detect_r_peaks_ecg, find_heartbeats_in_eeg,
                                 night_gate, score_beats)
from ghostbeat.leak import heart_leak, is_referenced
from ghostbeat.practice import FS, ecg_wave, pink_noise
from ghostbeat.wake import average_head_start, curve_onset


def test_moving_average_keeps_length_when_window_is_longer():
    # Real nights end with a short partial window; this used to crash.
    for n in (1, 5, 200):
        assert len(moving_average(np.ones(37), n)) == 37
    assert len(moving_average(np.array([]), 10)) == 0


def test_night_that_does_not_end_on_a_window_edge(rng):
    seconds = 61.3                      # last window is 1.3 s, shorter than the 2 s drift filter
    beats = np.arange(0.5, seconds - 1, 1.0)
    n = int(seconds * FS)
    eeg = 25 * pink_noise(n, rng) + 0.06 * 1000 * ecg_wave(beats, n, rng)
    found, _ = find_heartbeats_in_eeg(eeg, FS)
    assert isinstance(found, np.ndarray)


def test_ecg_polarity_is_consistent(rng):
    # A lead where the up swing (R) and the down swing (S, 30 ms later) are
    # nearly the same size. Picking the bigger one beat by beat jumps between
    # them; one polarity per block keeps every beat on the same wave.
    beats = np.arange(0.5, 178, 0.9)
    n = int(180 * FS)
    t = np.arange(n) / FS
    ecg = 5 * rng.standard_normal(n)
    for b in beats:
        r, s_ = 500.0, 500.0 * rng.uniform(0.9, 1.1)
        ecg += r * np.exp(-((t - b) ** 2) / (2 * 0.006 ** 2)) - s_ * np.exp(-((t - b - 0.03) ** 2) / (2 * 0.006 ** 2))
    found = detect_r_peaks_ecg(ecg, FS)
    truth = (beats * FS).astype(int)
    lag = np.array([found[np.argmin(np.abs(found - q))] - q for q in truth]) / FS
    assert np.std(lag) < 0.005          # every beat timed on the same wave
def test_heart_leak_meter_sees_a_planted_blip(rng):
    beats = np.arange(0.5, 598, 0.95)
    n = int(600 * FS)
    noise = 20 * pink_noise(n, rng)
    ecg = ecg_wave(beats, n, rng) * 1000
    idx = (beats * FS).astype(int)
    strong, _ = heart_leak(noise + 0.05 * ecg, FS, idx)
    none, _ = heart_leak(noise, FS, idx)
    assert strong["leak_ratio"] > 4 * none["leak_ratio"]
    assert strong["level"] in ("clear", "strong") and none["level"] in ("none", "slight")
    assert strong["beat_detectability"] > none["beat_detectability"]


def test_referenced_channel_names():
    assert is_referenced("C4-A1") and is_referenced("EEG C3-M2") and is_referenced("C4 - A2")
    assert is_referenced("C4A1") and is_referenced("O2A1") and is_referenced("F3A2")   # CAP nights n13 to n15
    from ghostbeat.io import is_eeg
    assert is_eeg("C4A1") and is_eeg("F3A2") and not is_eeg("CHIN1") and not is_eeg("ECG")
    assert not is_referenced("C4-P4") and not is_referenced("Fpz-Cz") and not is_referenced("ECG")


def test_night_gate_hides_scattered_sure_windows():
    few = pd.DataFrame({"start_s": np.arange(100) * 30.0, "rhythm": 0.2, "ok": [True] + [False] * 99})
    many = few.assign(ok=[i % 3 == 0 for i in range(100)])
    assert not night_gate(few)["ok"].any()
    assert night_gate(many)["ok"].sum() == many["ok"].sum()
    assert MIN_SURE_SHARE == 0.02


def _curve(rel_t, onset, size):
    return np.where(rel_t > onset, size * np.clip((rel_t - onset) / 3, 0, 1), 0.0)


def test_curve_onset_finds_a_known_rise(rng):
    rel_t = np.arange(-30, 20, 0.25)
    c = _curve(rel_t, -2.0, 5.0) + 0.01 * rng.standard_normal(len(rel_t))
    on = curve_onset(rel_t, c)
    assert on is not None and -2.0 < on < -1.0        # 20% of a 3 s ramp starting at -2 s is -1.4 s


def test_average_head_start_recovers_a_planted_lead(rng):
    rel_t = np.arange(-30, 20, 0.25)
    hearts = [_curve(rel_t, -2.0, 4.0) + 0.05 * rng.standard_normal(len(rel_t)) for _ in range(8)]
    brains = [_curve(rel_t, 0.0, 0.4) + 0.005 * rng.standard_normal(len(rel_t)) for _ in range(8)]
    out = average_head_start(rel_t, hearts, brains, n_boot=300)
    assert out["nights"] == 8
    assert 1.5 < out["head_start_s"] < 2.5
    assert out["head_start_ci_low"] <= out["head_start_s"] <= out["head_start_ci_high"]
    assert average_head_start(rel_t, hearts[:2], brains[:2]) is None


def test_clean_removes_the_heart_blip(practice_dir, tmp_path):
    import os
    from ghostbeat.clean import clean_edf
    from ghostbeat.io import load_edf
    src = os.path.join(practice_dir, "practice1.edf")
    out = str(tmp_path / "clean.edf")
    report = clean_edf(src, out)
    by = {r["channel"]: r for r in report}
    assert by["C4-A1"]["leak_after"] < 0.3 * by["C4-A1"]["leak_before"]
    a, b = load_edf(src), load_edf(out)
    assert set(a.signals) == set(b.signals)
    assert np.allclose(a.signals["ECG1-ECG2"][0], b.signals["ECG1-ECG2"][0], atol=1)   # untouched
    import pytest
    from ghostbeat import GhostbeatError
    with pytest.raises(GhostbeatError):
        clean_edf(src, out)                     # refuses to overwrite by accident
    with pytest.raises(GhostbeatError):
        clean_edf(src, src, overwrite=True)     # never writes over the original
