"""Command line: python3 -m ghostbeat <command>

  practice   make practice nights with known answers
  download   fetch nights from the free CAP Sleep Database (PhysioNet)
  analyse    run everything on a folder of .edf + .txt pairs
  clean      save a copy of a recording with the heart blip removed from EEG
  demo       rebuild the web page's demo figures from practice nights
"""
import argparse
import logging
import os
import sys
import urllib.request

from .errors import GhostbeatError

# PhysioNet's own site. Its official open data mirror on Amazon S3 serves the
# same files and is used when the main site can't be reached.
CAP_BASE = "https://physionet.org/files/capslpdb/1.0.0/"
CAP_MIRROR = "https://physionet-open.s3.amazonaws.com/capslpdb/1.0.0/"
log = logging.getLogger("ghostbeat")


def cmd_practice(a):
    from .practice import make_practice_set
    for name, lead, n in make_practice_set(a.out, a.minutes):
        print(f"{name}: heart leads by {lead} s, {n} wake ups")


def _fetch(name, dest):
    """Download one CAP file, trying PhysioNet then its official mirror."""
    last = None
    for base in (CAP_BASE, CAP_MIRROR):
        try:
            urllib.request.urlretrieve(base + name, dest + ".part")
            os.replace(dest + ".part", dest)          # never leave half files behind
            return base
        except Exception as e:
            last = e
            if os.path.exists(dest + ".part"):
                os.remove(dest + ".part")
    raise GhostbeatError(f"{name} could not be downloaded ({last}).")


def _sha256(path):
    import hashlib
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def cmd_download(a):
    os.makedirs(a.out, exist_ok=True)
    sums_path = os.path.join(a.out, "SHA256SUMS.txt")
    try:
        if not os.path.isfile(sums_path):
            _fetch("SHA256SUMS.txt", sums_path)
        with open(sums_path) as fh:
            sums = {ln.split()[1]: ln.split()[0] for ln in fh if len(ln.split()) == 2}
    except (GhostbeatError, OSError, IndexError):
        sums = {}
        print("note: the checksum list couldn't be read, so files are not verified", file=sys.stderr)
    failed = 0
    for r in a.records:
        if not r.replace("_", "").isalnum():           # names like n1, ins3, nfle12
            print(f"skipped odd record name: {r!r}", file=sys.stderr)
            continue
        for ext in (".txt", ".edf"):
            dest = os.path.join(a.out, r + ext)
            if os.path.isfile(dest) and os.path.getsize(dest) > 0:
                print("have", dest)
                continue
            print("downloading", r + ext, flush=True)
            try:
                _fetch(r + ext, dest)
                want = sums.get(r + ext)
                if want and _sha256(dest) != want:
                    os.remove(dest)
                    raise GhostbeatError(f"{r + ext} did not match PhysioNet's checksum and was deleted.")
            except GhostbeatError as e:
                failed += 1
                print(f"  failed: {e}", file=sys.stderr)
    return 1 if failed else 0


def cmd_analyse(a):
    from .pipeline import analyse_record, find_pairs, summarise
    from .report import write_report
    import pandas as pd
    results = []
    for name, edf, txt in find_pairs(a.data, a.records):
        try:
            results.append(analyse_record(edf, txt, a.kind, a.max_hours))
        except GhostbeatError as e:
            log.warning("%s", e)
        except Exception as e:                           # unexpected: report, keep going
            log.exception("%s: unexpected problem (%s), skipped", name, e)
    if not results:
        raise GhostbeatError("No recordings could be analysed.")
    events, summary, per_record = summarise(results)
    write_report(results, events, summary, per_record, a.out)
    ch = pd.concat([r.channels.head(1) for r in results], ignore_index=True)
    print("Heartbeat from brainwaves (best channel per night):")
    print(ch[["record", "channel", "sensitivity", "precision", "confident_share",
              "sensitivity_confident", "precision_confident", "hr_error_bpm"]].round(2).to_string(index=False))
    print("\nHeart head start per night (seconds, above 0 = heart first):")
    print(per_record.round(2).to_string(index=False))
    print(f"\nWrote tables and charts to {a.out}")


def cmd_clean(a):
    from .clean import clean_edf
    for row in clean_edf(a.input, a.output, a.overwrite):
        print(f"{row['channel']}: heart leak {row['leak_before']:.2f} ({row['level_before']}) "
              f"-> {row['leak_after']:.2f} ({row['level_after']})")
    print("wrote", a.output)


def cmd_demo(a):
    from .demo import build_demo
    print("wrote", build_demo(a.data, a.out))


def main(argv=None):
    ap = argparse.ArgumentParser(prog="ghostbeat", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("-v", "--verbose", action="store_true")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("practice"); p.add_argument("--out", default="data/practice")
    p.add_argument("--minutes", type=float, default=40); p.set_defaults(fn=cmd_practice)
    p = sub.add_parser("download"); p.add_argument("records", nargs="+")
    p.add_argument("--out", default="data/cap"); p.set_defaults(fn=cmd_download)
    p = sub.add_parser("analyse"); p.add_argument("--data", required=True); p.add_argument("--out", required=True)
    p.add_argument("--kind", default="arousal", choices=["arousal", "awakening"])
    p.add_argument("--records", nargs="*"); p.add_argument("--max-hours", type=float)
    p.set_defaults(fn=cmd_analyse)
    p = sub.add_parser("clean"); p.add_argument("input"); p.add_argument("output")
    p.add_argument("--overwrite", action="store_true"); p.set_defaults(fn=cmd_clean)
    p = sub.add_parser("demo"); p.add_argument("--data", default="data/practice")
    p.add_argument("--out", default="web/demo.json"); p.set_defaults(fn=cmd_demo)
    a = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO if a.verbose or a.cmd == "analyse" else logging.WARNING,
                        format="%(message)s")
    try:
        return a.fn(a) or 0
    except GhostbeatError as e:
        print(f"ghostbeat: {e}", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
