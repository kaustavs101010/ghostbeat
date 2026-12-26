"""Run the whole analysis on one recording or a folder of recordings.

A folder holds pairs: NAME.edf (signals) and NAME.txt (CAP expert labels).
One bad file is reported and skipped; it never stops the batch.
"""
import logging
import os
import re
from dataclasses import dataclass

import numpy as np
import pandas as pd

from .errors import GhostbeatError
from .heartbeat import (beat_confidence, confident_beats, night_gate, detect_r_peaks_ecg, find_heartbeats_in_eeg,
                        heart_rate_error, periodicity_score, remove_heartbeats, score_beats)
from .leak import heart_leak, is_referenced
from .quality import channel_health, heart_rhythm
from .io import load_edf, read_cap_labels
from .wake import (average_head_start, bootstrap_median, brain_activity_curve, event_average, head_starts,
                   heart_rate_curve, wake_events)

log = logging.getLogger("ghostbeat")

GROUPS = {"n": "healthy", "ins": "insomnia", "narco": "narcolepsy", "nfle": "frontal lobe epilepsy",
          "rbd": "REM behaviour disorder", "plm": "periodic leg movements",
          "sdb": "sleep disordered breathing", "brux": "bruxism", "practice": "practice"}


def group_of(name):
    m = re.match(r"([a-z]+)", name.lower())
    return GROUPS.get(m.group(1), m.group(1)) if m else "unknown"


@dataclass
class RecordResult:
    name: str
    channels: pd.DataFrame        # heartbeat finding per EEG channel
    events: pd.DataFrame          # head start per wake up event
    heart_avg: tuple              # (t, mean bpm change, n) around events, real ECG
    heart_avg_eeg: tuple          # same, heart rate from EEG only
    brain_avg: tuple              # same, brain activity
    best_channel: str
    brain_channel: str
    health: pd.DataFrame = None   # recording health check per channel
    rhythm: dict = None           # heart rate and variability from the real ECG
    warnings: list = None
    leak: pd.DataFrame = None     # heart leak meter per EEG channel
    blips: dict = None            # channel -> (time s, average heart blip)


def analyse_record(edf_path, txt_path, kind="arousal", max_hours=None):
    """Analyse one night. Raises GhostbeatError with a plain message on bad input."""
    name = os.path.splitext(os.path.basename(edf_path))[0]
    rec = load_edf(edf_path, max_hours)
    if rec.ecg_label is None:
        raise GhostbeatError(f"{name}: no heart (ECG) channel, so there is no answer key.")
    if not rec.eeg_labels:
        raise GhostbeatError(f"{name}: no scalp EEG channels found.")
    ecg, fs = rec.signals[rec.ecg_label]
    ref = detect_r_peaks_ecg(ecg, fs)
    if len(ref) < 30:
        raise GhostbeatError(f"{name}: too few heartbeats found in the heart channel to use it.")

    # Part 1: heartbeats from each EEG channel, scored against the ECG
    # The heart channel can be sampled at a different rate from the EEG (CAP
    # night n4: EEG 100 Hz, ECG 200 Hz). Beats are moved between rates by time.
    ref_at = lambda f: np.unique(np.round(ref * f / fs).astype(int))
    rows, beats_by_ch, fs_of, conf_of, blips = [], {}, {}, {}, {}
    for lab in rec.eeg_labels:
        x, fs_x = rec.signals[lab]
        found, q = find_heartbeats_in_eeg(x, fs_x)
        conf = night_gate(beat_confidence(x, fs_x, found))
        ref_x = ref_at(fs_x)
        row = score_beats(found, ref_x, fs_x)
        lk, blip = heart_leak(x, fs_x, ref_x)
        if blip is not None:
            blips[lab] = (np.arange(len(blip)) / fs_x - len(blip) / (2 * fs_x), blip)
        sure = confident_beats(found, conf, fs_x)
        sure_ref = confident_beats(ref_x, conf, fs_x)
        row.update(record=name, group=group_of(name), channel=lab, fs=fs_x, match_quality=q,
                   referenced=is_referenced(lab), leak_ratio=lk["leak_ratio"], leak_level=lk["level"],
                   blip_p2p=lk["blip_p2p"], beat_detectability=lk["beat_detectability"],
                   periodicity=periodicity_score(x, fs_x), hr_error_bpm=heart_rate_error(found, ref_x, fs_x),
                   confident_share=float(np.mean(conf["ok"])) if len(conf) else 0.0,
                   sensitivity_confident=score_beats(sure, sure_ref, fs_x)["sensitivity"] if len(sure_ref) else np.nan,
                   precision_confident=score_beats(sure, sure_ref, fs_x)["precision"] if len(sure_ref) else np.nan)
        rows.append(row)
        beats_by_ch[lab], fs_of[lab], conf_of[lab] = found, fs_x, conf
    if not rows:
        raise GhostbeatError(f"{name}: no usable EEG channel.")
    # Heartbeat channel, chosen blind (without the ECG): ear or mastoid
    # referenced channels first, because on real nights they carry several
    # times more heart; then the strongest heart rhythm.
    channels = pd.DataFrame(rows).sort_values(["referenced", "periodicity"], ascending=False).reset_index(drop=True)
    best = channels.iloc[0]["channel"]
    # Brain activity channel: the one with the least heart leak (measured
    # with the real ECG), so heart blips can't pose as brain activity.
    lr = channels["leak_ratio"].fillna(np.inf)
    quiet = channels.loc[lr.idxmin(), "channel"] if np.isfinite(lr.min()) else channels.iloc[-1]["channel"]

    # Part 2: heart versus brain at each wake up
    labels = read_cap_labels(txt_path, rec.start)
    if labels.attrs.get("skipped_rows"):
        log.info("%s: %d label rows could not be read and were skipped", name, labels.attrs["skipped_rows"])
    events = wake_events(labels, kind=kind)
    clean = remove_heartbeats(rec.signals[quiet][0], ref_at(fs_of[quiet]), fs_of[quiet])
    br_grid, br = brain_activity_curve(clean, fs_of[quiet])
    hr_grid, hr = heart_rate_curve(ref, fs)
    eg_grid, eg = heart_rate_curve(beats_by_ch[best], fs_of[best])
    ev = head_starts(events, hr_grid, hr, br_grid, br).assign(source="real ECG")
    ev2 = head_starts(events, eg_grid, eg, br_grid, br).assign(source="EEG only")
    # EEG only timing is kept only where the heartbeat was confident around the event
    ok = conf_of[best]["ok"].to_numpy() if len(conf_of[best]) else np.array([], bool)
    def sure(t0):
        w = [int(t // 30) for t in (t0 - 30, t0, t0 + 10)]
        return all(0 <= k < len(ok) and ok[k] for k in w)
    unsure = ~np.array([sure(t) for t in ev2["event_time_s"]], bool) if len(ev2) else np.array([], bool)
    for c in ("heart_onset_s", "head_start_vs_label_s", "head_start_vs_brainwaves_s"):
        ev2[c] = ev2[c].astype(object)
        ev2.loc[unsure, c] = None
    table = pd.concat([ev, ev2], ignore_index=True).assign(
        record=name, group=group_of(name), event_kind=kind, eeg_heart_channel=best)
    log.info("%s: %d ECG beats, heart from %s, brain from %s, %d %s events",
             name, len(ref), best, quiet, len(events), kind)
    health = pd.DataFrame([{"record": name, "channel": lab, **channel_health(
        rec.signals[lab][0], rec.signals[lab][1],
        float(channels.loc[channels.channel == lab, "periodicity"].iloc[0]) if lab in fs_of else None)}
        for lab in rec.signals])
    rhythm = {"record": name, "group": group_of(name), "ecg_hz": fs, **heart_rhythm(ref, fs)}
    if fs < 250:
        rec.warnings.append(f"The heart channel is sampled at {fs:g} Hz, so beat to beat variability (RMSSD) is rough.")
    leak = channels[["record", "group", "channel", "referenced", "leak_ratio", "leak_level", "blip_p2p",
                     "beat_detectability"]].copy()
    return RecordResult(name, channels, table, event_average(hr_grid, hr, events),
                        event_average(eg_grid, eg, events), event_average(br_grid, br, events), best, quiet,
                        health, rhythm, list(rec.warnings), leak, blips)


def find_pairs(folder, names=None):
    """List (name, edf, txt) for every complete pair in a folder."""
    if not os.path.isdir(folder):
        raise GhostbeatError(f"Folder not found: {folder}")
    names = names or sorted(os.path.splitext(f)[0] for f in os.listdir(folder) if f.lower().endswith(".edf"))
    pairs = []
    for n in names:
        edf, txt = os.path.join(folder, n + ".edf"), os.path.join(folder, n + ".txt")
        if os.path.isfile(edf) and os.path.isfile(txt):
            pairs.append((n, edf, txt))
        else:
            log.warning("%s: missing .edf or .txt, skipped", n)
    return pairs


def summarise(results):
    """Per group and per record summaries of the head start."""
    ev = pd.concat([r.events for r in results], ignore_index=True)
    rows = []
    for (grp, src), d in ev.groupby(["group", "source"]):
        for col, what in [("head_start_vs_brainwaves_s", "brainwaves"), ("head_start_vs_label_s", "expert label")]:
            vals = pd.to_numeric(d[col], errors="coerce").dropna()
            m, lo, hi = bootstrap_median(vals)
            rows.append({"group": grp, "heart_source": src, "compared_with": what, "records": d["record"].nunique(),
                         "events_used": len(vals), "events_total": len(d), "median_head_start_s": m,
                         "ci95_low": lo, "ci95_high": hi,
                         "share_heart_first": float((vals > 0).mean()) if len(vals) else np.nan})
    per = []
    for (rec, src), d in ev.groupby(["record", "source"]):
        vals = pd.to_numeric(d["head_start_vs_brainwaves_s"], errors="coerce").dropna()
        m, lo, hi = bootstrap_median(vals)
        per.append({"record": rec, "group": d["group"].iloc[0], "heart_source": src, "events_used": len(vals),
                    "median_head_start_s": m, "ci95_low": lo, "ci95_high": hi})
    return ev, pd.DataFrame(rows), pd.DataFrame(per)


def average_onsets(results):
    """Heart versus brain from night averaged curves, per group and overall.

    Steadier than timing every wake up on its own: single wake ups are
    noisy, so only a third get a clear onset, while the average of a night's
    wake ups always has one. Uses the real heart channel.
    """
    rows = []
    groups = sorted({group_of(r.name) for r in results})
    for g in groups + ["all"]:
        rs = [r for r in results if g == "all" or group_of(r.name) == g]
        if not rs:
            continue
        out = average_head_start(rs[0].heart_avg[0], [r.heart_avg[1] for r in rs], [r.brain_avg[1] for r in rs])
        if out:
            rows.append({"group": g, "events": int(sum(r.heart_avg[2] for r in rs)), **out})
    return pd.DataFrame(rows)


def compare_groups(per_record, a="healthy", b="insomnia", source="real ECG"):
    """Do two groups differ in head start? Mann Whitney test on per night medians.

    Uses one number per night, so a night with many wake ups can't outvote
    the others. Returns None when either group has fewer than 3 nights.
    """
    from scipy.stats import mannwhitneyu
    d = per_record[per_record.heart_source == source]
    x = d.loc[d.group == a, "median_head_start_s"].dropna().to_numpy()
    y = d.loc[d.group == b, "median_head_start_s"].dropna().to_numpy()
    if len(x) < 3 or len(y) < 3:
        return None
    p = float(mannwhitneyu(x, y, alternative="two-sided").pvalue)
    return {"group_a": a, "group_b": b, "nights_a": len(x), "nights_b": len(y),
            "median_a_s": float(np.median(x)), "median_b_s": float(np.median(y)), "p_value": p,
            "plain": "clear difference" if p < 0.05 else "no clear difference"}
