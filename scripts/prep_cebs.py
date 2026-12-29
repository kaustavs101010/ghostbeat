import json, sys, numpy as np, wfdb
from scipy.signal import butter, sosfiltfilt, resample_poly
d = sys.argv[1]; out = {}
for i in range(1, 21):
    rec = f"b{i:03d}"
    r = wfdb.rdrecord(f"{d}/{rec}"); a = wfdb.rdann(f"{d}/{rec}", "atr")
    fs = r.fs; resp = r.p_signal[:, r.sig_name.index("RESP")]
    syms = set(a.symbol)
    b0 = np.sort(a.sample[np.isin(a.symbol, ["N"])] / fs)
    beats = [b0[0]]
    for b in b0[1:]:
        if b - beats[-1] > 0.25: beats.append(b)
    beats = np.array(beats)
    sos = butter(2, [0.05, 1.0], btype="band", fs=fs, output="sos")
    rs = sosfiltfilt(sos, resp)
    rs30 = resample_poly(rs, 3, 500)  # 5000 -> 30 Hz
    rs30 = (rs30 - rs30.mean()) / rs30.std()
    out[rec] = {"beats": [round(float(b), 4) for b in beats], "resp30": [round(float(v), 3) for v in rs30], "dur": len(resp) / fs}
    ibi = np.diff(beats)
    print(rec, syms, len(beats), "HR %.1f" % (60 / ibi.mean()), "dur %.0f" % (len(resp) / fs))
json.dump(out, open(sys.argv[2], "w"))
