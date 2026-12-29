# Ghostbeat Together

Made by Kaustav Sharma. For learning and wellness, not a medical device.

**Question:** do two people's hearts and breathing move together, and who leads, using nothing but one ordinary webcam?

## Why it's new

Researchers have studied *physiological synchrony* for years (couples, parents and babies, choirs, teams), but always with stick on sensors in a lab. Apps that share two heart rates need two smartwatches, and the ones we found show the two numbers side by side, with at most an unexplained "in sync" figure. We found no tool that measures heart and breathing synchrony, and who leads, for two people from **one camera**, with a proper test against chance. The parts are known science (camera pulse reading, synchrony statistics); putting them together for everyone, with no extra equipment, is the new step.

## How it works

1. **Pulse from skin colour.** Each heartbeat pushes a little more blood into the face, so the skin darkens by about 0.3%. For each person, the mean red, green and blue of the cheeks and forehead are turned into a pulse wave with the POS method (Wang and colleagues, IEEE TBME 2017), band passed to 42 to 180 beats a minute. Beats are found as peaks, then refined against the person's own average pulse shape; intervals that disagree with their neighbours by more than 25% are dropped.
2. **Breathing from the shoulders.** A band of the picture below each face is fixed in place (so breathing in the head doesn't leak in) and its row brightness profile is tracked with a whole pixel search plus one dimensional Lucas Kanade. The face's height in the frame is a back up.
3. **Four parts.** Settle (10 s), Apart (60 s, look away), Breathe together (60 s, both follow a 4 s in, 6 s out guide), Eye contact (2 min).
4. **Heart sync:** the best correlation of the two heart rate curves (0.02 to 0.5 Hz) within 4 s of lag. **Breathing sync:** phase locking value of the two breathing curves.
5. **Against chance:** each score is compared with 199 stand ins for the second person that keep their own rhythm (the same power at every frequency) but have random timing. "In sync" means the real pairing beat more than 95% of them.
6. **Who leads:** the lag of the best heart correlation, when at least 0.75 s. Breathing never names a leader.
7. **Built in camera check:** in Breathe together both breathing curves must follow the guide (phase locking of at least 0.5), or no breathing result is given.

## Validation

Real heartbeats (ECG beat marks) and real breathing (chest band) from 20 healthy adults, CEBS database on PhysioNet. For each of 40 pairs, a two person camera recording is rendered frame by frame: skin colour pulses with the person's real beats (light, medium and dark skin), shoulders move with their real breathing, heads sway, light flickers, sensor grain is added. The analysis is the code the web page runs.

| Test | Result |
|---|---|
| Strangers (different people, different days) called "heart in sync" | 2 of 40 (5%, as designed) |
| Strangers called "breathing in sync" | 3 of 40 |
| The same chance test on perfect sensor signals, 380 stranger pairs | heart 6.6%, breathing 4.2% |
| Linked pairs (half of one person's rhythm copied into the other, 1.5 s later): heart sync found | 29 of 40 |
| ... and the right person named as leader | 29 of 29 |
| Linked pairs: breathing sync found | 37 of 40 |
| Heart rate from the rendered camera recordings, median error | 0.2 beats a minute |

A full session was also run in a real (headless) Chrome with the test video as the camera: both heart rates came out within 1 to 2 beats a minute, the camera check passed, and breathing sync was found.

## Limits

- The test videos are rendered, not real webcams. Real cameras add compression, autofocus and exposure changes, and published camera pulse methods typically land within about 5 beats a minute online. Expect noisier results than the table.
- Darker skin gives a weaker camera pulse; good light in front of the face matters more.
- Talking, laughing and big movements blur the pulse; the session asks people to stay still.
- Heart synchrony between people is a small effect and short sessions often show none. The chance test keeps false alarms near 1 in 20, so a single "in sync" result can still be luck.
- Two people per camera for now.

## Files

- `web/together.html`, `web/together.js`, `web/together.css`: the page.
- `web/together-core.js`: the analysis, shared by the page, the tests and the validation.
- `web/tests/together.test.js`, `web/tests/together-sim.js`: tests and the frame renderer.
- `scripts/prep_cebs.py`, `scripts/validate_together.js`, `scripts/make_together_example.js`: validation and the example result.
