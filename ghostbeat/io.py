"""Reading recordings safely.

EDF files: signals. CAP .txt files: the expert labels from the CAP Sleep
Database. Everything is checked, and problems become GhostbeatError with a
plain message instead of a crash.
"""
import os
import re
from dataclasses import dataclass, field
from datetime import datetime

import numpy as np
import pandas as pd

from .errors import GhostbeatError

MAX_FILE_BYTES = 4 * 1024 ** 3    # refuse files over 4 GB
ECG_RE = re.compile(r"ecg|ekg", re.I)
NOT_BRAIN_RE = re.compile(r"annotation|emg|eog|resp|spo2|sao2|flow|thor|abdo|pleth|light|pos|snore|leg|plm|"
                          r"mic|status|event|loc|roc|termist|torace|addome|dx|sx|chin|ecg|ekg", re.I)
SCALP_RE = re.compile(r"^(eeg\s*)?(fp|af|fc|cp|po|tp|ft|f|c|p|o|t)\d*z?"
                      r"(\s*[-:]?\s*(fp|af|fc|cp|po|tp|ft|f|c|p|o|t|a|m)\d*z?)?(\b|$)", re.I)


def is_ecg(label):
    return bool(ECG_RE.search(label))


def is_eeg(label):
    """Standard scalp electrode names such as C4-A1, C4A1, Fp2-F4 or EEG Fpz-Cz."""
    return not NOT_BRAIN_RE.search(label) and bool(SCALP_RE.match(label.strip()))


@dataclass
class Recording:
    path: str
    start: datetime
    signals: dict = field(default_factory=dict)   # label -> (samples, fs)
    warnings: list = field(default_factory=list)  # plain notes about the file

    @property
    def ecg_label(self):
        return next((l for l in self.signals if is_ecg(l)), None)

    @property
    def eeg_labels(self):
        return [l for l in self.signals if is_eeg(l)]


def load_edf(path, max_hours=None, min_fs=100.0):
    """Load an EDF file. Only channels sampled at min_fs Hz or more are kept.

    pyedflib is tried first. Some real files break the EDF rules slightly
    (for example a digital minimum outside the allowed range, as in CAP night
    ins1), and pyedflib refuses them; those are read by Ghostbeat's own
    lenient reader instead, with a note in rec.warnings.
    """
    if not os.path.isfile(path):
        raise GhostbeatError(f"File not found: {path}")
    size = os.path.getsize(path)
    base = os.path.basename(path)
    if size < 512:
        raise GhostbeatError(f"{base} is too small to be an EDF recording.")
    if size > MAX_FILE_BYTES:
        raise GhostbeatError(f"{base} is over 4 GB; split it into shorter files.")
    try:
        rec = _load_with_pyedflib(path, max_hours, min_fs)
    except GhostbeatError:
        raise
    except Exception as e:
        rec = read_edf_lenient(path, max_hours, min_fs)
        why = str(e).replace(path, base).replace(os.path.abspath(path), base)
        rec.warnings.append(f"The file breaks the EDF rules slightly ({why}); it was read with the lenient reader.")
    if not rec.signals:
        raise GhostbeatError(f"{base} has no channels at {min_fs:g} Hz or more.")
    return rec


def _load_with_pyedflib(path, max_hours, min_fs):
    import pyedflib
    f = pyedflib.EdfReader(path)
    try:
        rec = Recording(path=path, start=f.getStartdatetime())
        for i, lab in enumerate(f.getSignalLabels()):
            fs = float(f.getSampleFrequency(i))
            if not np.isfinite(fs) or fs < min_fs:
                continue
            n = int(f.getNSamples()[i])
            if max_hours:
                n = min(n, int(max_hours * 3600 * fs))
            rec.signals[lab.strip()] = (f.readSignal(i, 0, n), fs)
    finally:
        f.close()
    return rec


def _num(text, default=None):
    try:
        v = float(text.strip())
        return v if np.isfinite(v) else default
    except ValueError:
        return default


def read_edf_lenient(path, max_hours=None, min_fs=100.0):
    """Read an EDF file directly with numpy, forgiving small header mistakes.

    Checks the sizes that matter for safety (channel count, samples per
    record, file length) strictly, and replaces bad scaling fields with the
    EDF defaults instead of giving up.
    """
    base = os.path.basename(path)
    with open(path, "rb") as fh:
        head = fh.read(256)
        txt = lambda a, n: head[a:a + n].decode("latin-1", "replace").strip()
        if txt(0, 8) != "0":
            raise GhostbeatError(f"{base} is not an EDF file.")
        ns = int(_num(txt(252, 4), 0))
        if not 1 <= ns <= 512:
            raise GhostbeatError(f"{base} has an unsupported channel count.")
        rec_dur = _num(txt(244, 8), 0)
        if not rec_dur or rec_dur <= 0:
            raise GhostbeatError(f"{base} has an invalid record duration.")
        sig = fh.read(ns * 256)
        if len(sig) < ns * 256:
            raise GhostbeatError(f"{base} is cut short inside its header.")
        pos = [0]

        def field(n):
            out = [sig[pos[0] + i * n: pos[0] + (i + 1) * n].decode("latin-1", "replace").strip() for i in range(ns)]
            pos[0] += ns * n
            return out
        labels = field(16); field(80); field(8)
        pmin, pmax = [_num(v) for v in field(8)], [_num(v) for v in field(8)]
        dmin, dmax = [_num(v, -32768) for v in field(8)], [_num(v, 32767) for v in field(8)]
        field(80)
        spr = [int(_num(v, 0)) for v in field(8)]
        if any(not 1 <= v <= 1_000_000 for v in spr):
            raise GhostbeatError(f"{base} has an invalid number of samples per record.")
        rec_bytes = 2 * sum(spr)
        n_rec = (os.path.getsize(path) - 256 - ns * 256) // rec_bytes
        declared = int(_num(txt(236, 8), -1))
        if declared > 0:
            n_rec = min(n_rec, declared)
        if max_hours:
            n_rec = min(n_rec, int(np.ceil(max_hours * 3600 / rec_dur)))
        if n_rec < 1:
            raise GhostbeatError(f"{base} has no recorded data.")
        raw = np.fromfile(fh, dtype="<i2", count=n_rec * sum(spr)).reshape(n_rec, sum(spr))
    try:
        d, t = txt(168, 8).split("."), txt(176, 8).split(".")
        yy = int(d[2]); start = datetime(2000 + yy if yy < 85 else 1900 + yy, int(d[1]), int(d[0]), int(t[0]), int(t[1]), int(t[2]))
    except Exception:
        start = datetime(2000, 1, 1)
    rec = Recording(path=path, start=start)
    col = 0
    for i, lab in enumerate(labels):
        fs = spr[i] / rec_dur
        block = raw[:, col:col + spr[i]].reshape(-1).astype(float)
        col += spr[i]
        if fs < min_fs:
            continue
        drange = (dmax[i] - dmin[i]) or 1.0
        if pmin[i] is None or pmax[i] is None or pmax[i] == pmin[i]:
            gain, offset = 1.0, 0.0
        else:
            gain = (pmax[i] - pmin[i]) / drange
            offset = pmin[i] - dmin[i] * gain
        rec.signals[lab or f"Channel {i + 1}"] = (block * gain + offset, fs)
    return rec


def read_cap_labels(path, recording_start):
    """Read CAP expert labels into a table: event, stage, duration, onset (s).

    Handles the format's variations: times written 22:08:39 or 22.08.39,
    with or without a Position column, and nights that cross midnight.
    Rows that can't be read are skipped and counted, not fatal.
    """
    if not os.path.isfile(path):
        raise GhostbeatError(f"Label file not found: {path}")
    with open(path, encoding="latin-1") as fh:
        lines = fh.read().splitlines()
    head = next((i for i, l in enumerate(lines) if "Event" in l and "Time" in l), None)
    if head is None:
        raise GhostbeatError(f"{os.path.basename(path)} has no label table (no 'Time' and 'Event' header).")
    cols = [c.strip() for c in lines[head].split("\t")]
    find = lambda word: next((c for c in cols if word.lower() in c.lower()), None)
    tcol, ecol, dcol, scol = find("Time"), find("Event"), find("Duration"), find("Stage")
    start_sec = recording_start.hour * 3600 + recording_start.minute * 60 + recording_start.second
    rows, skipped = [], 0
    for line in lines[head + 1:]:
        parts = line.split("\t")
        if len(parts) < len(cols) - 1 or not line.strip():
            skipped += bool(line.strip())
            continue
        r = dict(zip(cols, (p.strip() for p in parts)))
        m = re.match(r"^(\d{1,2})[:.](\d{2})[:.](\d{2})", r.get(tcol, ""))
        if not m:
            skipped += 1
            continue
        h, mi, s = (int(v) for v in m.groups())
        dur = pd.to_numeric(r.get(dcol, ""), errors="coerce") if dcol else np.nan
        rows.append({"event": r.get(ecol, ""), "stage": r.get(scol, "") if scol else "",
                     "duration": dur, "onset": float(((h * 3600 + mi * 60 + s) - start_sec) % 86400)})
    out = pd.DataFrame(rows, columns=["event", "stage", "duration", "onset"])
    out.attrs["skipped_rows"] = skipped
    return out.sort_values("onset").reset_index(drop=True)
