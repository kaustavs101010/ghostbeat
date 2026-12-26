"""Build web/demo.json (the figures on the Ghostbeat page) from practice nights."""
import json
import os

import numpy as np

from .heartbeat import detect_r_peaks_ecg, find_heartbeats_in_eeg, remove_heartbeats
from .io import load_edf, read_cap_labels
from .pipeline import analyse_record, find_pairs, summarise
from .wake import brain_activity_curve, event_average, heart_rate_curve, wake_events

PLANTED = {"practice1": 1.0, "practice2": 2.5, "practice3": 4.0}


def build_demo(practice_dir, out_path, show="practice3"):
    rec = load_edf(os.path.join(practice_dir, show + ".edf"))
    fs = rec.signals["C4-A1"][1]
    eeg, ecg, quiet = (rec.signals[k][0] for k in ("C4-A1", "ECG1-ECG2", "Fp2-F4"))
    ref = detect_r_peaks_ecg(ecg, fs)
    found, _ = find_heartbeats_in_eeg(eeg, fs)
    ev = wake_events(read_cap_labels(os.path.join(practice_dir, show + ".txt"), rec.start))

    # 40 s clip around the third wake up, halved in rate to keep the file small
    t0 = ev[2]
    a, b, step = int((t0 - 25) * fs), int((t0 + 15) * fs), 2
    clip = {"fs": fs / step, "event": 25.0,
            "eeg": np.round(eeg[a:b:step], 1).tolist(), "ecg": np.round(ecg[a:b:step], 0).tolist(),
            "eegBeats": [round((x - a) / fs, 3) for x in found if a <= x < b]}

    hg, hr = heart_rate_curve(ref, fs)
    hg2, hr2 = heart_rate_curve(found, fs)
    bg, br = brain_activity_curve(remove_heartbeats(quiet, ref, fs), fs)
    t, avg_hr, k = event_average(hg, hr, ev)
    _, avg_hr2, _ = event_average(hg2, hr2, ev)
    _, avg_br, _ = event_average(bg, br, ev)

    results = [analyse_record(e, x) for _, e, x in find_pairs(practice_dir)]
    _, _, per = summarise(results)
    import pandas as pd
    channels = pd.concat([r.channels for r in results], ignore_index=True)
    demo = {
        "clip": clip,
        "average": {"t": np.round(t, 2).tolist(), "hr": np.round(avg_hr, 2).tolist(),
                    "hrEeg": np.round(avg_hr2, 2).tolist(), "brain": np.round(avg_br, 3).tolist(), "events": k},
        "records": [{"record": r.record, "planted": PLANTED.get(r.record), "source": r.heart_source,
                     "median": round(r.median_head_start_s, 2), "lo": round(r.ci95_low, 2), "hi": round(r.ci95_high, 2),
                     "n": int(r.events_used)} for r in per.itertuples()],
        "channels": [{"record": r.record, "channel": r.channel, "f1": round(r.f1, 3), "sens": round(r.sensitivity, 3),
                      "prec": round(r.precision, 3), "hrErr": round(r.hr_error_bpm, 2)} for r in channels.itertuples()],
    }
    with open(out_path, "w") as fh:
        json.dump(demo, fh, separators=(",", ":"))
    return out_path
