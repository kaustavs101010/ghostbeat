# Ghostbeat

**The heartbeat hidden in your brainwaves.** Every EEG recording carries a faint copy of the heart. Ghostbeat measures how much of it leaks into each channel, removes it, follows the heartbeat when the signal is strong enough, says plainly when it isn't, and times the heart against the brain when a sleeper stirs.

**Try it: [kaustavs101010.github.io/ghostbeat](https://kaustavs101010.github.io/ghostbeat/)**. A real sleep lab night is built in, so it works with one press and no equipment.

**New in 0.7.0: [Ghostbeat Together](https://kaustavs101010.github.io/ghostbeat/together.html).** No EEG needed: two people, one ordinary webcam, four minutes. It finds both heartbeats in the tiny colour changes of the skin, both breaths in the rise and fall of the shoulders, and checks whether the two hearts and breaths move together more than chance would give, and who leads whom. See [docs/TOGETHER.md](docs/TOGETHER.md).

Made by Kaustav Sharma. Not a medical device. For research, education and wellness only.

![The Ghostbeat web app: a real sleep recording with each heartbeat found in the brainwave marked in red](docs/images/landing.png)

## What you need

- **To try it:** nothing. The web app has a real 30 minute night from the CAP Sleep Database and a made up practice night built in.
- **For your own night:** a brainwave (EEG) recording, made with scalp electrodes. A stethoscope, smartwatch, ring or phone can't record brainwaves.
- **Where recordings come from:** an overnight sleep study at a clinic (usually saved as EDF; you can usually ask for a copy), an EEG headset (Emotiv's EmotivPRO exports EDF; OpenBCI saves BDF, which Ghostbeat reads; Muse apps such as Mind Monitor save CSV that needs converting to EDF), or free public nights on [PhysioNet](https://physionet.org/).

## What it found on 24 real sleep nights

Tested on 24 nights from the [CAP Sleep Database](https://doi.org/10.13026/C2VC79) (15 healthy sleepers, 9 with insomnia), each with a real heart sensor used only to check the answers.

| Question | Result |
|---|---|
| Is the heart in the brainwaves? | Yes. Averaged over the night, an ear referenced channel (such as C4-A1) carried a clear heart blip on 22 of 24 nights, typically 0.8 times the size of the brainwaves. Neighbour to neighbour channels (such as C4-P4) carried about half as much. |
| Can it be followed beat by beat, with no heart sensor? | On 5 of 24 nights. Those were the nights where the heart blip was at least about 1.6 times the brainwave level. There, Ghostbeat was sure for a median of 50% of the night and 93% (median) of the beats it reported were real. On the other 19 nights it marked the whole night unsure instead of guessing. |
| Does the heart wake before the brain? | Not on these nights. Averaged over 2,864 brief wake ups, the brainwaves quickened 0.3 s before the expert's mark and the heart rate rose 0.7 s after it: the heart came about 1.0 s after the brain (95% range 0.8 to 1.2 s). Healthy and insomnia nights looked the same (p = 0.95). |

The heart leak meter predicts which nights work, so a recording can be checked in seconds before anyone relies on its brainwave heart rate. Full details: [docs/WRITEUP.md](docs/WRITEUP.md).

![For each real night, heart leak against how much of the night had a sure heartbeat](results/cap24/figures/leak_vs_sure.png)

## See the idea in ten seconds

The web app opens with real brainwave snippets from a sleeping person, each lined up on a heartbeat. One snippet shows nothing. Average a few hundred and the heart's blip rises out of the noise, because brainwaves aren't timed to the heart and cancel out, while the blip is the same every time. Switch from an ear referenced electrode (C4-A1) to a neighbouring pair (C4-P4) and the blip almost disappears. That contrast is what the heart leak meter measures.

![Watch the heart appear: averaging brainwave snippets lined up on heartbeats](docs/images/watch-the-heart-appear.png)

## What's inside

| Path | What it is |
|---|---|
| `web/` | The browser app. Reads EDF and BDF files inside the tab; nothing is uploaded. |
| `web/together.html`, `web/together-core.js` | Ghostbeat Together: heart and breathing sync for two people from one webcam. |
| `scripts/` | The Together validation run and example builder (CEBS database, PhysioNet). |
| `ghostbeat/` | The Python toolkit: the same methods, plus batch reports, cleaning and the wake up timing. |
| `tests/`, `web/tests/` | 44 Python tests and 29 browser code tests (20 Ghostbeat, 9 Together), run on every change. |
| `results/cap24/` | Tables and charts from the 24 real nights. |
| `results/practice/` | Results from made up practice nights with known answers. |
| `docs/WRITEUP.md` | Short research write up. |
| `docs/images/` | Pictures of the web app. |

## Features

- **Ghostbeat Together (new).** Two people sit side by side in front of one webcam. Pulse from skin colour (POS method), breathing from shoulder movement, then heart rate sync and breathing sync during eye contact, tested against 199 stand ins with the same rhythm but random timing, plus who leads whom (from the heart only). A shared breathing guide doubles as a built in camera check. Result picture and CSV; no video kept or sent.

- **Heart leak meter.** Averages every brain channel around the real heartbeats and reports how big the heart blip is next to the brainwaves.
- **Heart blip remover.** In the web app, press **Save a clean copy** after an analysis to download the recording with the heart blip removed from every brain channel (on the built in real night, C4-A1 drops from 3.6 times the brainwaves to 13%). In the toolkit, `ghostbeat clean in.edf out.edf` does the same. The original is never changed.
- **Printable report.** Print or save the results as a PDF from the web app.

![Save a clean copy: the heart leak in each brain channel before and after, and the average heart blip disappearing](docs/images/remove-the-heart.png)

- **Heartbeat from brainwaves.** Finds beats with no heart sensor and marks each 30 seconds as sure or unsure. A night with too few sure stretches is marked unsure as a whole.
- **Heart versus brain at wake ups.** Night averaged timing with 95% intervals, and a group comparison.
- **Recording health check.** Flags flat, clipped, humming and heart contaminated channels.
- **Heart through the night.** Heart rate range and variability (RMSSD, SDNN) from the heart channel. Wellness numbers only.
- **Private by design.** The web app runs entirely in the browser with a strict security policy (see `SECURITY.md`).

## Quick start

```
python3 -m pip install .
ghostbeat practice --out data/practice
ghostbeat analyse --data data/practice --out results/practice
```

Real nights from the CAP Sleep Database (downloads are checked against PhysioNet's checksums):

```
ghostbeat download --out data/cap n1 n2 n3 ins1 ins2 ins3
ghostbeat analyse --data data/cap --out results/cap
```

Remove the heart blip from a recording that has a heart channel:

```
ghostbeat clean night.edf night_clean.edf
```

Web app on your own computer:

```
cd web && python3 -m http.server 8000
```

Then open http://localhost:8000. (Opening `index.html` straight from the folder won't work, because browsers block workers on files opened that way.)

## Tests

```
python3 -m pytest -q tests
node --test web/tests/ghostbeat.test.js web/tests/together.test.js
```

The Ghostbeat Together validation on real heart and breathing recordings (download the CEBS database b001 to b020 from PhysioNet first):

```
python3 scripts/prep_cebs.py path/to/cebsdb phys.json
node scripts/validate_together.js phys.json together-validation.json 40
```

## How it works, briefly

- **Heart leak:** average each brain channel around every real heartbeat. Brainwaves aren't locked to the heart, so they cancel out and the heart blip is left. Its peak to peak size is compared with the channel's typical level.
- **Heartbeat from brainwaves:** filter to 12 to 40 Hz, find the heart period in each 30 s window from the repeating pattern, build a median beat shape, and keep matches that fit the rhythm. A window is sure only when the rhythm is clear and the beats agree with it.
- **Wake up timing:** at every expert marked brief wake up, line up heart rate and fast brainwave power (8 to 30 Hz, on the channel with the least heart leak). Average per night, then find when each curve passes 20% of its rise. Nights are resampled to get 95% intervals.

## Limits

- 24 nights from one database, recorded with similar equipment. Headbands and other layouts may behave differently.
- Heart rate is read once per beat, so timing is good to about half a second.
- Brief wake ups here are the CAP A2 and A3 phases. Other scoring rules may give different timing.
- Practice nights have a stronger heart signal than most real nights, so practice accuracy (about 98%) is not what to expect on real recordings.

## Credits

Data: CAP Sleep Database (Terzano and colleagues, Sleep Medicine, 2001), published on PhysioNet (Goldberger and colleagues, Circulation, 2000), under the Open Data Commons Attribution licence 1.0. The wake up question builds on Sforza, Jouny and Ibanez, Clinical Neurophysiology, 2000, who found the heart rate rising before microarousals. Earlier work finding heartbeats in single channel EEG: brMEGA ("Get rid of the beat in mobile EEG applications", bioRxiv, 2021), which also checks first whether the heart is present at all.

Ghostbeat Together: pulse from skin colour uses the POS method (Wang, den Brinker, Stuijk and de Haan, IEEE Transactions on Biomedical Engineering, 2017). Tests use the CEBS database (Garcia-Gonzalez and colleagues, PhysioNet, Open Data Commons Attribution licence 1.0).

Cite Ghostbeat with `CITATION.cff`.

## Licence

Apache License 2.0 (see `LICENSE` and `NOTICE`). Copyright 2026 Kaustav Sharma. The CAP Sleep Database results are shared under its Open Data Commons Attribution licence 1.0.
