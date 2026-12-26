import datetime as dt

import numpy as np
import pytest

from ghostbeat import GhostbeatError, onset_time, wake_events, bootstrap_median
from ghostbeat.io import is_ecg, is_eeg, load_edf, read_cap_labels
from ghostbeat.pipeline import analyse_record, find_pairs, summarise


def test_onset_of_a_clean_step():
    t = np.arange(0, 100, 0.25)
    y = np.where(t >= 48, 10.0, 0.0) + 0.01 * np.random.default_rng(0).standard_normal(len(t))
    assert onset_time(t, y, 50) == pytest.approx(-2.0, abs=0.3)


def test_no_rise_gives_none():
    t = np.arange(0, 100, 0.25)
    assert onset_time(t, np.zeros_like(t) + 0.01 * np.sin(t), 50) is None


def test_bootstrap_ignores_missing():
    m, lo, hi = bootstrap_median([1.0, None, 2.0, 3.0, float("nan")])
    assert m == 2.0 and lo <= m <= hi
    assert np.isnan(bootstrap_median([])[0])


@pytest.mark.parametrize("label,eeg,ecg", [
    ("C4-A1", True, False), ("EEG Fpz-Cz", True, False), ("Fp2-F4", True, False),
    ("ECG1-ECG2", False, True), ("EKG", False, True), ("ROC-LOC", False, False),
    ("EMG1-EMG2", False, False), ("SAO2", False, False), ("DX1-DX2", False, False)])
def test_channel_names(label, eeg, ecg):
    assert is_eeg(label) == eeg and is_ecg(label) == ecg


def _labels(tmp_path, body, header="Sleep Stage\tPosition\tTime [hh:mm:ss]\tEvent\tDuration[s]\tLocation"):
    p = tmp_path / "x.txt"
    p.write_text("Patient ID:\tx\n\n" + header + "\n" + body)
    return str(p)


def test_labels_dot_times_and_midnight(tmp_path):
    p = _labels(tmp_path, "S2\tSupine\t23.59.50\tSLEEP-S2\t30\tC4-A1\nS2\tSupine\t00.00.20\tMCAP-A3\t8\tC4-A1\n"
                          "S2\tSupine\tgarbage\tMCAP-A3\t8\tC4-A1\n")
    lab = read_cap_labels(p, dt.datetime(2026, 1, 1, 23, 59, 0))
    assert list(lab["onset"]) == [50.0, 80.0]
    assert lab.attrs["skipped_rows"] == 1


def test_labels_without_position_column(tmp_path):
    p = _labels(tmp_path, "S2\t22:00:10\tMCAP-A2\t5\n", header="Sleep Stage\tTime [hh:mm:ss]\tEvent\tDuration[s]")
    lab = read_cap_labels(p, dt.datetime(2026, 1, 1, 22, 0, 0))
    assert lab.loc[0, "onset"] == 10.0


def test_labels_bad_file(tmp_path):
    p = tmp_path / "bad.txt"
    p.write_text("nothing here")
    with pytest.raises(GhostbeatError):
        read_cap_labels(str(p), dt.datetime(2026, 1, 1))


def test_wake_events_gap_and_awakenings(tmp_path):
    rows = "".join(f"S2\tSupine\t22.00.{s:02d}\tMCAP-A3\t5\tC4\n" for s in (10, 20, 50))
    rows += "S2\tSupine\t22.01.00\tSLEEP-S2\t30\tC4\nW\tSupine\t22.01.30\tSLEEP-S0\t30\tC4\n"
    lab = read_cap_labels(_labels(tmp_path, rows), dt.datetime(2026, 1, 1, 22, 0, 0))
    assert list(wake_events(lab, "arousal", min_gap=30)) == [10.0, 50.0]
    assert list(wake_events(lab, "awakening")) == [90.0]


def test_bad_edf_is_a_clear_error(tmp_path):
    p = tmp_path / "fake.edf"
    p.write_bytes(b"0" * 2048)
    with pytest.raises(GhostbeatError):
        load_edf(str(p))
    with pytest.raises(GhostbeatError):
        load_edf(str(tmp_path / "missing.edf"))


def test_end_to_end_recovers_planted_head_starts(practice_dir):
    results = [analyse_record(e, t) for _, e, t in find_pairs(practice_dir)]
    _, _, per = summarise(results)
    ecg = per[per.heart_source == "real ECG"].set_index("record")["median_head_start_s"]
    for rec, planted in [("practice1", 1.0), ("practice2", 2.5), ("practice3", 4.0)]:
        assert abs(ecg[rec] - planted) < 1.2, (rec, ecg[rec])
    assert ecg["practice1"] < ecg["practice2"] < ecg["practice3"]
    best = results[0].channels.iloc[0]
    assert best["channel"] == "C4-A1" and best["sensitivity"] > 0.9
