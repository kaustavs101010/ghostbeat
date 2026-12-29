# Changelog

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
