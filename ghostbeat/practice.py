"""Make practice sleep recordings with known answers, for testing the code.

These are NOT real people. Each fake night has a heart signal, three brain
channels with a small heart blip leaking in (as happens in real EEG), and
wake up events where the heart starts speeding up a known number of seconds
before the brainwaves change. If the analysis gets those numbers back, the
code works. Real conclusions need the real CAP Sleep Database.
"""
import os
from datetime import datetime, timedelta

import numpy as np
import pyedflib
from scipy import signal

FS = 256


def pink_noise(n, rng):
    w = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / FS)
    f[0] = f[1]
    x = np.fft.irfft(w / np.sqrt(f), n)
    return x / x.std()


def ecg_wave(beat_times, n, rng):
    """Sum of bumps (P, Q, R, S, T waves) placed at each beat, in millivolts."""
    t = np.arange(n) / FS
    y = np.zeros(n)
    shape = [(-0.2, 0.025, 0.12), (-0.03, 0.01, -0.15), (0.0, 0.01, 1.2),
             (0.03, 0.01, -0.3), (0.25, 0.05, 0.3)]
    for bt in beat_times:
        a, b = np.searchsorted(t, [bt - 0.35, bt + 0.5])
        tt = t[a:b] - bt
        for off, wid, amp in shape:
            y[a:b] += amp * np.exp(-0.5 * ((tt - off) / wid) ** 2)
    return y + 0.02 * rng.standard_normal(n)


def make_night(name, minutes, lead_s, seed, out_dir):
    rng = np.random.default_rng(seed)
    n = int(minutes * 60 * FS)
    dur = n / FS
    # wake up events every 60 to 120 s
    events, t = [], 60.0
    while t < dur - 60:
        events.append(t)
        t += rng.uniform(60, 120)
    # heart rate: resting 58 bpm, slow drift, plus a rise starting lead_s before each event
    tg = np.arange(0, dur, 0.05)
    hr = 58 + 2 * np.sin(2 * np.pi * tg / 400) + 1.0 * rng.standard_normal(len(tg)).cumsum() * 0.01
    for e in events:
        x = np.clip(tg - (e - lead_s), 0, None)
        rise = rng.uniform(10, 16)
        hr += rise * (1 - np.exp(-x / 1.5)) * np.exp(-np.clip(x - 6, 0, None) / 8)
    beats, bt = [], 0.5
    while bt < dur - 1:
        beats.append(bt)
        bt += 60.0 / np.interp(bt, tg, hr) + 0.01 * rng.standard_normal()
    ecg = ecg_wave(beats, n, rng)

    # brain channels: slow sleep waves, plus faster waves for a while after each event
    tt = np.arange(n) / FS
    burst = np.zeros(n)
    for e in events:
        burst += np.where((tt >= e) & (tt < e + rng.uniform(4, 12)), 1.0, 0.0)
    sos_a = signal.butter(3, [8, 13], btype="band", fs=FS, output="sos")
    sos_b = signal.butter(3, [15, 25], btype="band", fs=FS, output="sos")
    chans = {}
    leak = {"C4-A1": 0.06, "O2-A1": 0.04, "Fp2-F4": 0.008}  # mV of heart per mV ECG
    for i, (lab, g) in enumerate(leak.items()):
        bg = 25 * pink_noise(n, rng)  # microvolts
        fast = burst * (12 * signal.sosfiltfilt(sos_a, rng.standard_normal(n)) * 3
                        + 6 * signal.sosfiltfilt(sos_b, rng.standard_normal(n)) * 3)
        chans[lab] = bg + fast + g * 1000 * ecg * (1 if i % 2 == 0 else -1)
    chans["ECG1-ECG2"] = ecg * 1000  # microvolts

    start = datetime(2026, 1, 1, 23, 0, 0)
    edf = os.path.join(out_dir, name + ".edf")
    w = pyedflib.EdfWriter(edf, len(chans), file_type=pyedflib.FILETYPE_EDFPLUS)
    heads = []
    for lab, x in chans.items():
        lim = float(np.ceil(np.abs(x).max() * 1.1))
        heads.append({"label": lab, "dimension": "uV", "sample_frequency": FS,
                      "physical_max": lim, "physical_min": -lim,
                      "digital_max": 32767, "digital_min": -32768})
    w.setSignalHeaders(heads)
    w.setStartdatetime(start)
    w.writeSamples([chans[h["label"]] for h in heads])
    w.close()

    # labels in CAP Sleep Database style
    lines = [f"Patient ID:\t{name}", "Recording Date:\t01/01/2026", "",
             "Sleep Stage\tPosition\tTime [hh:mm:ss]\tEvent\tDuration[s]\tLocation"]
    rows = []
    for k in range(int(dur // 30)):
        rows.append((k * 30, "S2", "SLEEP-S2", 30))
    for e in events:
        rows.append((round(e), "S2", "MCAP-A3", 8))
    for sec, st, ev, d in sorted(rows):
        clock = (start + timedelta(seconds=sec)).strftime("%H:%M:%S")
        lines.append(f"{st}\tSupine\t{clock}\t{ev}\t{d}\tC4-A1")
    with open(os.path.join(out_dir, name + ".txt"), "w") as f:
        f.write("\n".join(lines) + "\n")
    return len(events)


def make_practice_set(out_dir, minutes=40, leads=(1.0, 2.5, 4.0)):
    """Write practice1..N, one per planted head start. Returns [(name, lead, events)]."""
    os.makedirs(out_dir, exist_ok=True)
    made = []
    for i, lead in enumerate(leads):
        name = f"practice{i + 1}"
        made.append((name, lead, make_night(name, minutes, lead, seed=10 + i, out_dir=out_dir)))
    return made
