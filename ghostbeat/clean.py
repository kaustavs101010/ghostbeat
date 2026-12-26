"""Remove the heart blip from EEG channels and save a clean copy.

Uses the recording's own heart (ECG) channel for the beat times, then
subtracts the average heart blip from every brain channel, block by block
(see heartbeat.remove_heartbeats). Other channels are copied unchanged.
The original file is never modified.
"""
import os

import numpy as np

from .errors import GhostbeatError
from .heartbeat import detect_r_peaks_ecg, remove_heartbeats
from .io import is_ecg, is_eeg
from .leak import heart_leak


def clean_edf(in_path, out_path, overwrite=False):
    """Write out_path: a copy of in_path with heart blips removed from EEG.

    Returns a list of dicts, one per cleaned channel, with the heart leak
    before and after. Raises GhostbeatError with a plain message on problems.
    """
    import pyedflib
    if not os.path.isfile(in_path):
        raise GhostbeatError(f"File not found: {in_path}")
    if os.path.abspath(in_path) == os.path.abspath(out_path):
        raise GhostbeatError("The clean copy needs a different file name from the original.")
    if os.path.exists(out_path) and not overwrite:
        raise GhostbeatError(f"{out_path} already exists. Choose another name or pass --overwrite.")
    try:
        r = pyedflib.EdfReader(in_path)
    except Exception as e:
        raise GhostbeatError(f"This file can't be cleaned because it breaks the EDF rules ({e}).")
    try:
        heads = r.getSignalHeaders()
        labels = [h["label"].strip() for h in heads]
        data = [r.readSignal(i) for i in range(len(labels))]
        start = r.getStartdatetime()
        file_type = pyedflib.FILETYPE_EDFPLUS if r.filetype in (pyedflib.FILETYPE_EDFPLUS,) else pyedflib.FILETYPE_EDF
    finally:
        r.close()
    ecg_i = next((i for i, l in enumerate(labels) if is_ecg(l)), None)
    if ecg_i is None:
        raise GhostbeatError("This file has no heart (ECG) channel, so the heart blip can't be located.")
    fs_ecg = heads[ecg_i]["sample_frequency"] if "sample_frequency" in heads[ecg_i] else heads[ecg_i]["sample_rate"]
    ref = detect_r_peaks_ecg(data[ecg_i], fs_ecg)
    if len(ref) < 30:
        raise GhostbeatError("Too few heartbeats were found in the heart channel to clean anything.")
    report = []
    for i, lab in enumerate(labels):
        h = heads[i]
        fs = h["sample_frequency"] if "sample_frequency" in h else h["sample_rate"]
        if not is_eeg(lab) or fs < 100 or len(data[i]) < 60 * fs:
            continue
        beats = np.unique(np.round(ref * fs / fs_ecg).astype(int))
        before, _ = heart_leak(data[i], fs, beats)
        cleaned = remove_heartbeats(data[i], beats, fs)
        lo, hi = h["physical_min"], h["physical_max"]
        data[i] = np.clip(cleaned, min(lo, hi), max(lo, hi))
        after, _ = heart_leak(data[i], fs, beats)
        report.append({"channel": lab, "leak_before": before["leak_ratio"], "leak_after": after["leak_ratio"],
                       "level_before": before["level"], "level_after": after["level"]})
    if not report:
        raise GhostbeatError("No brain (EEG) channels at 100 Hz or more were found to clean.")
    tmp = out_path + ".part"
    w = pyedflib.EdfWriter(tmp, len(labels), file_type=file_type)
    try:
        w.setSignalHeaders(heads)
        w.setStartdatetime(start)
        w.writeSamples(data)
    finally:
        w.close()
    os.replace(tmp, out_path)            # never leave a half written file behind
    return report
