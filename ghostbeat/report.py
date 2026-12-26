"""Charts and tables written after a batch run."""
import os

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

INK, RED, GREY = "#16181d", "#d7263d", "#8a8f98"
GROUP_COLOURS = {"healthy": RED, "insomnia": "#b0626e", "practice": RED}
plt.rcParams.update({"font.family": "DejaVu Sans", "axes.edgecolor": INK, "axes.labelcolor": INK})


def _colour(group, i):
    return GROUP_COLOURS.get(group, ["#4f5560", "#8a8f98", "#c2a0a6"][i % 3])


def _style(ax):
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.tick_params(colors=INK, labelsize=9)


def write_report(results, events, summary, per_record, out_dir):
    fig_dir = os.path.join(out_dir, "figures")
    os.makedirs(fig_dir, exist_ok=True)
    channels = pd.concat([r.channels for r in results], ignore_index=True)
    channels.to_csv(os.path.join(out_dir, "beats_from_eeg.csv"), index=False)
    events.to_csv(os.path.join(out_dir, "head_starts.csv"), index=False)
    summary.to_csv(os.path.join(out_dir, "group_summary.csv"), index=False)
    per_record.to_csv(os.path.join(out_dir, "record_summary.csv"), index=False)
    pd.concat([r.health for r in results if r.health is not None], ignore_index=True).to_csv(
        os.path.join(out_dir, "recording_health.csv"), index=False)
    pd.DataFrame([r.rhythm for r in results if r.rhythm]).to_csv(os.path.join(out_dir, "heart_rhythm.csv"), index=False)
    leak = [r.leak for r in results if r.leak is not None]
    if leak:
        pd.concat(leak, ignore_index=True).to_csv(os.path.join(out_dir, "heart_leak.csv"), index=False)
    from .pipeline import average_onsets, compare_groups
    avg = average_onsets(results)
    if len(avg):
        avg.to_csv(os.path.join(out_dir, "average_onsets.csv"), index=False)
    cmp = compare_groups(per_record)
    if cmp:
        pd.DataFrame([cmp]).to_csv(os.path.join(out_dir, "group_comparison.csv"), index=False)
    notes = [f"{r.name}: {w}" for r in results for w in (r.warnings or [])]
    if notes:
        with open(os.path.join(out_dir, "notes.txt"), "w") as fh:
            fh.write("\n".join(notes) + "\n")

    # 1. which electrode carries the heart best
    piv = channels.groupby("channel")["f1"].median().sort_values()
    fig, ax = plt.subplots(figsize=(6, 0.35 * len(piv) + 1.4))
    ax.barh(piv.index, piv.values, color=RED)
    ax.set_xlim(0, 1)
    ax.set_xlabel("Heartbeats found correctly (F1, 1 = perfect)")
    _style(ax)
    fig.tight_layout()
    fig.savefig(os.path.join(fig_dir, "heartbeat_by_channel.png"), dpi=160)
    plt.close(fig)

    # 1b. the heart blip hiding in each channel (average over all nights)
    by_ch = {}
    for r in results:
        for lab, (t, blip) in (r.blips or {}).items():
            by_ch.setdefault(lab, []).append(np.interp(np.linspace(t[0], t[-1], 200), t, blip))
    if by_ch:
        labs = sorted(by_ch, key=lambda l: -np.ptp(np.mean(by_ch[l], axis=0)))[:6]
        fig, ax = plt.subplots(figsize=(7, 3.6))
        tt = np.linspace(-250, 250, 200)
        for i, lab in enumerate(labs):
            ax.plot(tt, np.mean(by_ch[lab], axis=0), color=RED if i == 0 else GREY, lw=2 if i == 0 else 1,
                    alpha=1 if i == 0 else 0.7, label=lab)
        ax.axvline(0, color=GREY, ls=":", lw=1)
        ax.set_xlabel("Milliseconds from the heartbeat (R wave)")
        ax.set_ylabel("Average EEG (microvolts)")
        ax.legend(fontsize=8, frameon=False, ncol=2)
        _style(ax)
        fig.tight_layout()
        fig.savefig(os.path.join(fig_dir, "heart_blip_by_channel.png"), dpi=160)
        plt.close(fig)

    # 1c. does the heart leak predict whether beats can be followed? (chosen channel per night)
    best = pd.concat([r.channels[r.channels.channel == r.best_channel] for r in results], ignore_index=True)
    if "leak_ratio" in best and best["leak_ratio"].notna().any():
        fig, ax = plt.subplots(figsize=(6, 3.8))
        ax.scatter(best["leak_ratio"], 100 * best["confident_share"], s=36, color=RED, alpha=0.85, edgecolor="white", lw=0.6)
        for _, row in best[best["confident_share"] > 0].iterrows():
            ax.annotate(row["record"], (row["leak_ratio"], 100 * row["confident_share"]), xytext=(5, 3),
                        textcoords="offset points", fontsize=8, color=INK)
        ax.set_xlabel("Heart blip size next to the brainwaves (heart leak)")
        ax.set_ylabel("Night with a sure heartbeat (%)")
        ax.set_ylim(-4, 100)
        _style(ax)
        fig.tight_layout()
        fig.savefig(os.path.join(fig_dir, "leak_vs_sure.png"), dpi=160)
        plt.close(fig)

    # 2. heart and brain around wake ups, per group
    groups = sorted({r.events["group"].iloc[0] for r in results if len(r.events)})
    fig, ax = plt.subplots(2, 1, figsize=(7, 5.5), sharex=True)
    for gi, g in enumerate(groups):
        rs = [r for r in results if len(r.events) and r.events["group"].iloc[0] == g]
        hr = [r.heart_avg[1] for r in rs if r.heart_avg[1] is not None]
        br = [r.brain_avg[1] for r in rs if r.brain_avg[1] is not None]
        if hr:
            ax[0].plot(rs[0].heart_avg[0], np.mean(hr, axis=0), label=f"{g} ({len(hr)} nights)", color=_colour(g, gi),
                       lw=2.2 if g == "healthy" else 1.8)
        if br:
            ax[1].plot(rs[0].brain_avg[0], np.mean(br, axis=0), label=f"{g} ({len(br)} nights)", color=_colour(g, gi),
                       lw=2.2 if g == "healthy" else 1.8)
    for a in ax:
        a.axvline(0, color=GREY, ls="--", lw=1)
        _style(a)
        if groups:
            a.legend(fontsize=8, frameon=False)
    ax[0].set_ylabel("Heart rate change (bpm)")
    ax[1].set_ylabel("Brain activity change (log power)")
    ax[1].set_xlabel("Seconds from the expert's wake up mark")
    fig.tight_layout()
    fig.savefig(os.path.join(fig_dir, "wake_up_average.png"), dpi=160)
    plt.close(fig)

    # 3. head start by group
    d = events[events["source"] == "real ECG"].copy()
    d["hs"] = pd.to_numeric(d["head_start_vs_brainwaves_s"], errors="coerce")
    data = [(g, x["hs"].dropna().to_numpy()) for g, x in d.groupby("group") if x["hs"].notna().any()]
    if data:
        fig, ax = plt.subplots(figsize=(6, 4))
        ax.boxplot([v for _, v in data], tick_labels=[g for g, _ in data])
        ax.axhline(0, color=GREY, ls="--", lw=1)
        ax.set_ylabel("Heart head start (s), above 0 = heart first")
        _style(ax)
        fig.tight_layout()
        fig.savefig(os.path.join(fig_dir, "head_start_by_group.png"), dpi=160)
        plt.close(fig)
