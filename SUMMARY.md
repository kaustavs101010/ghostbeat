# Ghostbeat: one page summary

**In one sentence:** Ghostbeat finds the heart hidden in brainwave (EEG) recordings: it measures how much leaks into each channel, removes it, follows the heartbeat when the signal is strong enough, and times the heart against the brain at wake ups.

Made by Kaustav Sharma. Not a medical device.

**Tested on 24 real nights** (CAP Sleep Database: 15 healthy, 9 insomnia), checked against each night's real heart sensor.

**What it found**
- **The heart is there.** Ear referenced channels (such as C4-A1) carried a clear heart blip on 22 of 24 nights.
- **Beat by beat, usually too faint.** The heartbeat could be followed from brainwaves alone on 5 of 24 nights. There, 93% (median) of the beats Ghostbeat reported were real. On the rest it said "not sure" instead of guessing.
- **The heart leak predicts it.** Every night that worked had a heart blip at least 1.6 times the brainwave level. So one quick check tells you if a recording's brainwave heart rate can be trusted.
- **The heart did not wake first.** Over 2,864 brief wake ups, the brain quickened just before the expert's mark and the heart followed about 1 second later. Healthy and insomnia nights were the same.

**What it does**
- Heart leak meter (web app and Python)
- Heart blip remover: `ghostbeat clean in.edf out.edf`
- Heartbeat from brainwaves, shown only where it's sure
- Heart versus brain timing with 95% intervals, per night and per group
- Recording health check and a night heart summary
- Private browser app: files never leave the device. It opens on a real sleep recording and a live demo where the heartbeat rises out of averaged brainwaves

**What was fixed this round**
- A crash on 4 of the first 10 real nights
- Heart beat timing that jumped between waves
- Nights with channel names like C4A1 (no dash) were skipped; now read
- Downloads now verified against PhysioNet's checksums

**Next**
1. All 108 CAP nights and other databases with different electrode layouts
2. A small neural network, taught by the heart channel, for fainter heartbeats
3. Slow wave brain measures for the wake up timing
