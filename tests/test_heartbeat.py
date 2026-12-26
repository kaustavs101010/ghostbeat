import numpy as np
import pytest

from ghostbeat import GhostbeatError, find_heartbeats_in_eeg, remove_heartbeats, score_beats
from ghostbeat.heartbeat import detect_r_peaks_ecg, periodicity_score
from ghostbeat.practice import ecg_wave, pink_noise, FS


def _fake(seconds, leak, rng, bpm=62):
    """EEG made of pink noise plus `leak` times a synthetic ECG."""
    beats = np.arange(0.5, seconds - 1, 60 / bpm)
    beats = beats + 0.01 * rng.standard_normal(len(beats))
    n = int(seconds * FS)
    ecg = ecg_wave(beats, n, rng) * 1000
    return 25 * pink_noise(n, rng) + leak * ecg, ecg, (beats * FS).astype(int)


def test_finds_beats_in_eeg(rng):
    eeg, ecg, truth = _fake(300, 0.06, rng)
    found, q = find_heartbeats_in_eeg(eeg, FS)
    s = score_beats(found, truth, FS)
    assert s["sensitivity"] > 0.9 and s["precision"] > 0.9
    assert 0 < q <= 1


def test_ecg_detector_is_near_perfect(rng):
    _, ecg, truth = _fake(300, 0.0, rng)
    s = score_beats(detect_r_peaks_ecg(ecg, FS), truth, FS)
    assert s["f1"] > 0.98


def test_no_heart_gives_weak_rhythm(rng):
    eeg, _, _ = _fake(300, 0.0, rng)
    assert periodicity_score(eeg, FS) < periodicity_score(_fake(300, 0.06, rng)[0], FS)


def test_flat_channel_returns_nothing():
    found, q = find_heartbeats_in_eeg(np.zeros(FS * 120), FS)
    assert len(found) == 0 and q == 0.0


def test_short_or_broken_input_is_a_clear_error():
    with pytest.raises(GhostbeatError):
        find_heartbeats_in_eeg(np.zeros(FS * 5), FS)
    with pytest.raises(GhostbeatError):
        find_heartbeats_in_eeg(np.full(FS * 120, np.nan), FS)
    with pytest.raises(GhostbeatError):
        find_heartbeats_in_eeg(np.zeros(1000), 0)


def test_nan_gaps_are_filled(rng):
    eeg, _, truth = _fake(300, 0.06, rng)
    eeg[FS * 100:FS * 101] = np.nan
    found, _ = find_heartbeats_in_eeg(eeg, FS)
    assert score_beats(found, truth, FS)["sensitivity"] > 0.85


def test_movement_spike_does_not_break_template(rng):
    eeg, _, truth = _fake(300, 0.06, rng)
    eeg[FS * 50:FS * 52] += 3000                         # a big movement artefact
    found, _ = find_heartbeats_in_eeg(eeg, FS)
    assert score_beats(found, truth, FS)["sensitivity"] > 0.85


def test_remove_heartbeats_shrinks_the_blip(rng):
    eeg, ecg, truth = _fake(300, 0.06, rng)
    clean = remove_heartbeats(eeg, truth, FS)
    before = np.mean([abs(eeg[b]) for b in truth[20:-20]])
    after = np.mean([abs(clean[b]) for b in truth[20:-20]])
    assert after < 0.5 * before


def test_score_counts_each_beat_once():
    s = score_beats([100, 101, 200], [100, 200], fs=256)
    assert s["sensitivity"] == 1.0 and s["precision"] == pytest.approx(2 / 3)
    assert score_beats([], [1, 2], 256)["f1"] == 0.0
