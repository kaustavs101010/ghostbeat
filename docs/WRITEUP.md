# The heartbeat hidden in sleep EEG: how often can it be used, and does the heart wake first?

**Kaustav Sharma**, Biomedical Engineering, Monash University (student project). Version 0.4, 23 December 2026.

## Summary

Scalp EEG picks up the heart's electrical field as a small blip on every beat. We asked three questions on 24 overnight recordings from the CAP Sleep Database: how big is that blip, can the heartbeat be followed beat by beat from EEG alone, and does heart rate rise before the brain at brief wake ups. Averaged over a night, an ear referenced channel carried a clear heart blip on 22 of 24 nights. Beat by beat, the heartbeat could only be followed on 5 nights, those where the blip was at least about 1.6 times the brainwave level; there 93% (median) of reported beats were real. A simple heart leak measure predicted which nights would work. At 2,864 expert marked brief wake ups, the brainwaves quickened 0.3 s before the mark and heart rate rose 0.7 s after it, so the heart followed the brain by about 1.0 s (95% interval 0.8 to 1.2 s), with no difference between healthy sleepers and people with insomnia. All code, tests and results are open, and the browser version analyses recordings without uploading them.

## Background

The heart's electric field reaches the scalp and appears in EEG as a cardiac field artifact. EEG researchers usually remove it. It can also be used: brMEGA (bioRxiv, 2021) found heartbeats in single channel sleep EEG with 96% precision and sensitivity in two people, after first checking whether the artifact was present at all. Separately, Sforza, Jouny and Ibanez (Clinical Neurophysiology, 2000) reported that heart rate always rose before the onset of microarousals, alongside early slow wave EEG changes. Ghostbeat started as an attempt to combine the two: recover the heartbeat from EEG, then time the heart against the brain.

## Data

24 nights from the CAP Sleep Database on PhysioNet: 15 healthy sleepers (n1 to n15) and 9 people with insomnia (ins1 to ins9). Night n16 was left out because it has no heart channel. Every night has scalp EEG (100 to 512 Hz), an ECG channel and expert labels for sleep stages and CAP phases. Files were taken from PhysioNet's official open data mirror and checked against PhysioNet's SHA256 checksums. Five files break the EDF header rules slightly and were read with a lenient reader.

## Methods

**Reference heartbeats.** R waves were found in the ECG with a Pan Tompkins style detector. The lead's polarity was fixed per night so every beat is timed on the same wave.

**Heart leak.** Each EEG channel was filtered to 1 to 40 Hz and averaged (median) in a 500 ms window around every R wave. The heart leak is the peak to peak size of this average divided by the typical spread of the signal in the same windows.

**Heartbeat from EEG alone.** The channel was chosen without the ECG: ear or mastoid referenced channels first, then the strongest heart rhythm. The signal was filtered to 12 to 40 Hz; the heart period in each 30 s window came from the autocorrelation of a clipped energy envelope; a median beat shape was matched along the night and matches were kept if they fitted the local rhythm. A 30 s window counted as sure when the rhythm was clear (autocorrelation at least 0.12), the beats agreed with it within 15% and their spacing varied by under 20%. If fewer than 2% of a night's windows were sure, the whole night was marked unsure; this rule was set on the first 10 nights, where scattered sure windows on otherwise unsure nights were often wrong. Beats were scored against the ECG with a 50 ms tolerance.

**Wake up timing.** Events were CAP A2 and A3 phase onsets at least 30 s apart. Heart rate came from the ECG beat intervals, each timed at its midpoint. Brain activity was log power at 8 to 30 Hz on the channel with the least heart leak, after subtracting the heart blip. For each night, both curves were averaged across its events (baseline 30 to 10 s before). Onset was the first time the night averaged curve stayed above baseline plus 20% of its rise for 1 s. Head start is brain onset minus heart onset (positive means the heart moved first). 95% intervals came from resampling nights 2,000 times, keeping each night's heart and brain curves together. Healthy and insomnia nights were compared with a Mann Whitney test on per night medians.

## Results

**The heart is in the EEG.** Ear referenced channels (45 channels across 24 nights) carried a clear heart blip (at least 0.4 times the brainwave level) on 22 of 24 nights; the largest blip per night was typically 0.8 times the brainwave level. Neighbour to neighbour channels carried about half as much (typically 0.4 times).

**Beat by beat it is usually too faint.** On the chosen channel, the median share of heartbeats found over the whole night was 12%. On 5 nights the heartbeat could be followed (table below). Every night with a sure heartbeat had a heart leak of at least 1.6 times. Three nights just below that (1.4 to 1.6 times) were marked unsure, as was every night with less.

| Night | Channel | Heart leak | Night sure | Right when sure | Beats found (all) |
|---|---|---|---|---|---|
| ins3 | C4-A1 | 3.88x | 69% | 96% | 81% |
| n9 | O2-A1 | 3.08x | 56% | 95% | 80% |
| n6 | O2-A1 | 2.54x | 50% | 93% | 78% |
| ins4 | C4-A1 | 1.99x | 3% | 74% | 32% |
| n10 | C4-A1 | 1.63x | 11% | 90% | 39% |

All 24 nights are in `results/cap24/beats_from_eeg.csv` and `heart_leak.csv`.

**The heart followed the brain.** Night averaged curves:

| Group | Nights | Events | Brain onset | Heart onset | Head start (95% interval) |
|---|---|---|---|---|---|
| Healthy | 15 | 1,672 | −0.26 s | +0.68 s | −0.94 s (−1.14 to −0.69) |
| Insomnia | 9 | 1,192 | −0.28 s | +0.98 s | −1.26 s (−1.88 to −0.56) |
| All | 24 | 2,864 | −0.27 s | +0.75 s | −1.01 s (−1.24 to −0.76) |

Timing each event on its own gave the same picture with more noise: heart rate rose a median of 1.8 s (healthy) and 2.4 s (insomnia) after the expert's mark, and the heart moved before the brainwaves in about half of the events where both had a clear onset. Healthy and insomnia nights did not differ (p = 0.95). As expected, heart rate was higher and beat to beat variability lower in the insomnia group (median 77 against 65 beats per minute; RMSSD 26 against 42 ms), but 9 nights are too few to say more, and some heart channels were sampled at only 100 to 200 Hz, which makes variability numbers rough.

## Discussion

The heartbeat in sleep EEG is real but, in standard lab recordings, usable beat by beat only on a minority of nights. Measuring the heart leak first tells which nights those are, which matters for anyone hoping to get heart rate from an EEG headband: the electrode layout decides more than the algorithm. An ear or mastoid reference helps; neighbour to neighbour channels mostly don't.

We did not see the heart move first. One reason may be what is being timed: CAP A phases are scored differently from the microarousals Sforza and colleagues used, and our brain measure is fast (8 to 30 Hz) power, while they noted early slow wave changes. Heart rate is also only measured once per beat, so timing finer than about half a second is uncertain. A heart rise that starts a few hundred milliseconds early could be hidden by that, but not one that leads by seconds.

## Limits

One database, similar recording equipment, 24 nights, and a small insomnia group. The sure window limits were set on made up practice nights, and the night rule on the first 10 real nights (n1 to n5, ins1 to ins5), so the other 14 are the fairer test. Among those 14, the 3 sure nights (n6, n9 and n10) were right 90 to 95% of the time, in line with the first 10. Event timing depends on the onset rule; the same rule was used for heart and brain.

## Next steps

All 108 CAP nights (including narcolepsy and epilepsy groups), other databases with different electrode layouts, a small neural network trained with the ECG as teacher for fainter heartbeats, and slow wave brain measures for the wake up timing.

## Code and data

Code, tests and every table: the Ghostbeat repository (`results/cap24/`). Data: CAP Sleep Database, doi:10.13026/C2VC79, Open Data Commons Attribution licence 1.0.

## References

1. Terzano MG and colleagues. Atlas, rules, and recording techniques for the scoring of cyclic alternating pattern (CAP) in human sleep. Sleep Medicine, 2001.
2. Goldberger AL and colleagues. PhysioBank, PhysioToolkit, and PhysioNet. Circulation, 2000. doi:10.1161/01.CIR.101.23.e215
3. Sforza E, Jouny C, Ibanez V. Cardiac activation during arousal in humans: further evidence for hierarchy in the arousal response. Clinical Neurophysiology, 2000;111(9):1611 to 1619.
4. Get rid of the beat in mobile EEG applications: a framework towards automated cardiogenic artifact detection and removal in single channel EEG (brMEGA). bioRxiv, 2021. doi:10.1101/2021.02.09.430184
5. Pan J, Tompkins WJ. A real time QRS detection algorithm. IEEE Transactions on Biomedical Engineering, 1985.
