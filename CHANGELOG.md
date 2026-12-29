# Changelog

## Unreleased: a Home page
- A new Home tab opens the site: a calm scroll story from night to morning. A night sky with the heartbeat drawn as the horizon, three short chapters (the heart hides in brain recordings, Ghostbeat finds it, what you get), how it works in three steps, four colour tiles and one closing button. Few numbers, plain words.
- The old opening view is now the Tour tab, unchanged. Every old link still lands in the right place, and the logo goes to Home.
- Ghostbeat Together gets a short opening above the tool: two pulses that fall into step, and two short chapters on how a camera sees a pulse and why it checks against chance.
- Motion is gentle and stops for people who ask for reduced motion. New files: home.css and home.js. No change to the analysis code, the numbers or the tests.

## 0.9.0 (30 Dec 2026): an editorial redesign
- New look: cool white paper, black ink and one pulse red, with Bodoni Moda headlines, Archivo text and Martian Mono numbers, all served from the site itself. Square corners, no rounded cards.
- The opening screen is the live night itself, full width, with the headline under it. Its full stop beats at the heart rate Ghostbeat is reading from the brainwave.
- The averaging demo is now a scroll scene on wide screens: scrolling adds heartbeats to the average, from 1 to 400, and the hidden blip appears. On phones it stays a slider with Play.
- Ghostbeat Together gets a red band with two pulses that fall into step. Who it is for is now an editorial list.
- One small change in the app code: the averaging chart scale was widened so a single snippet is no longer cut off. Nothing in the method, the numbers or the tests changed.

## 0.8.0 (30 Dec 2026): a new look, and tabs
- The site is redesigned: a dark night theme, Instrument Serif headlines, Hanken Grotesk text and JetBrains Mono labels, all served from the site itself (no outside font servers, so the strict security policy still holds).
- Tabs across the top: Overview, Try it, Research, Together, Open source and FAQ. They are views of one page, so the analysis keeps running while you move between them, and every old link (#app, #real, #faq and so on) still lands in the right place.
- New hero with the live heartbeat strip in a framed screen, a menu for phones, gentle reveal motion that turns off when the device asks for reduced motion.
- Ghostbeat Together uses the same header, footer and look.
- Nothing in the method, the numbers or the tests changed.

## 0.7.0 (29 Dec 2026): Ghostbeat Together, no EEG needed
- New page `together.html`: two people, one webcam, about four minutes. Settle, Apart (60 s), Breathe together (60 s, a 4 s in, 6 s out guide), Eye contact (2 min).
- Pulse for each person from skin colour (POS), beat by beat heart rate with a pulse shape check; breathing from shoulder movement in a band fixed in the frame (so head movement doesn't leak in), with the face height as a back up.
- Heart sync: best correlation of the two heart rate curves within 4 s of lag. Breathing sync: phase locking of the two breathing curves. Both are tested against 199 stand ins with the same rhythm and random timing (Fourier phase scrambled), so about 1 unrelated pair in 20 passes, as designed.
- Who leads: named from the heart only, when the follower is at least 0.75 s behind. Breathing never names a leader (in tests it was right only about 1 time in 5).
- Built in camera check: both breathing curves must follow the guide, or no breathing result is given.
- Result page with heart rates, a moment by moment sync chart and breathing; a result picture to save and a CSV of the numbers. Live pulse and heart rate while you sit.
- Validation on real heart and breathing recordings of 20 adults (CEBS database), 40 pairs of strangers and 40 linked pairs: heart false alarms 2 of 40, breathing 3 of 40; heart sync found in 29 of 40 linked pairs with the right leader every time; breathing sync found in 37 of 40.
- 9 new browser tests, including a whole session rendered frame by frame through the camera code.
- Main page: a Ghostbeat Together banner and menu link.

## 0.6.0 (29 Dec 2026): remove the heart, right in the browser
- New "Save a clean copy" in the web app: after an analysis of a file with a heart channel, Ghostbeat subtracts the average heart blip at every beat from each brain channel and downloads a new EDF or BDF file. The header, the heart channel and every other channel are copied unchanged. It runs in the tab like everything else; nothing is uploaded.
- Before and after table and chart: on the built in real night, the heart leak in C4-A1 drops from 3.6 times the brainwaves to 13% (the Python toolkit gets 10% on the same file).
- New "Print or save as PDF" button: a clean one to three page report of the results.
- Same method as the toolkit's `ghostbeat clean`, now in the browser code too (`removeHeartbeats`, and a writer that keeps the file's own scaling and digital range).
- Page files are now versioned, so a browser never mixes a cached old script with a new page.
- 3 new browser tests (20 in all): byte for byte write back, blip removal on a known answer, and the clean step end to end.

## 0.5.1 (26 Dec 2026): easy to try, honest about equipment
- New "What you need" section: trying it needs nothing; your own night needs a brainwave (EEG) recording, not a stethoscope or smartwatch; where recordings come from (sleep clinics, Emotiv, OpenBCI, Muse, PhysioNet).
- New built in real night: a 30 minute EDF excerpt of CAP night ins3, one press from the top of the page.
- The web app now reads BDF (24 bit) files, the format OpenBCI and BioSemi save.
- Link preview picture and tab icon; small fixes to charts and wording.

## 0.5.0 (26 Dec 2026): the finished web app
- New landing page that says what Ghostbeat is for in the first screen, with a real sleep recording (CAP night ins3) in place of the practice night.
- New "Watch the heart appear" demo: real brainwave snippets from CAP night n1 lined up on heartbeats, averaged live, with an ear referenced and a neighbour channel to compare.
- New sections: who it's for, open source and citation (with a copy button). Pricing replaced by a plain note that paid features are planned.
- Charts tidied for phones and dark mode; heart versus brain timing shown on a clear brain first or heart first scale.
- Licence: Apache 2.0.

## 0.4.0 (23 Dec 2026): tested on 25 real nights
- Real data: 25 CAP Sleep Database nights (16 healthy, 9 insomnia), downloaded from PhysioNet's official open data mirror and checked against PhysioNet's checksums.
- Fixed: a crash on nights whose length isn't a whole number of 30 s windows (4 of the first 10 real nights).
- Fixed: heart (ECG) beat timing could jump between the up and down swing of each beat; one polarity is now used per night.
- New: heart leak meter. Averages each brain channel around the real heartbeats and reports how big the heart blip is next to the brainwaves (Python and web app).
- New: `ghostbeat clean`, which saves a copy of a recording with the heart blip removed from every brain channel.
- New: night averaged heart versus brain timing with 95% intervals (steadier than timing each wake up alone).
- Changed: ear or mastoid referenced channels (such as C4-A1) are tried first for the heartbeat; the brain activity channel is the one with the least heart leak.
- Changed: a whole night is marked unsure when fewer than 2% of its 30 s windows are sure (scattered sure windows were often wrong on real nights).
- Downloads fall back to PhysioNet's mirror and are verified by checksum.
- Packaging (`pyproject.toml`), citation file, automatic tests on GitHub.

## 0.3.0 (22 Dec 2026)
- Confidence check per 30 s window, recording health check, heart rhythm summary, lenient EDF reader, mixed sampling rates.

## 0.2.0 (22 Dec 2026)
- Python package and web app rebuilt for safety and a professional look.
