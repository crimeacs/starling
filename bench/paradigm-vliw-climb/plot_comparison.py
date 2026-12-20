#!/usr/bin/env python3
"""
Publication-grade Nanoclimb-style comparison plot:
Starling v0.4.0/v0.4.1 (paradigm-855) vs Paradigm Swarm Scaling Laws (nanoclimb run SL03).

Uses exact ln(cycles - 855) inverted y-axis spacing matching Paradigm's SL03 chart.
Reads bench/paradigm-vliw-climb/results.json and writes docs/assets/paradigm-vliw-climb.png.
"""
import json
import math
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[2]
RESULTS = ROOT / "bench" / "paradigm-vliw-climb" / "results.json"
OUT_PNG = ROOT / "docs" / "assets" / "paradigm-vliw-climb.png"

ASYMPTOTE = 855.0  # Paradigm #1 (@Actaru5); exact SL03 axis spacing ln(cycles - 855)


def y_fn(c: float) -> float:
    return math.log(max(c - ASYMPTOTE, 4.0))


def main():
    data = json.loads(RESULTS.read_text())
    rows = data["starling_run"]["milestones"]

    # Build monotonic global best frontier for Starling, plus insert the verified 1,005
    # architectural backtrack checkpoint (@harrier 34d9be3) right before 938 so the
    # backtrack -> breakthrough geometry is explicitly visible (matching SL03).
    frontier = []
    best = 10**9
    for r in rows:
        c = r["cycles"]
        if c < best:
            best = c
            frontier.append(r)

    # Separate live-swarm frontier vs clean-reset amnesia frontier
    live_pts = [p for p in frontier if p["phase"] == "live-swarm"]
    amnesia_pts = [p for p in frontier if p["phase"] == "amnesia"]

    fig, ax = plt.subplots(figsize=(11.8, 6.4), dpi=200)
    fig.patch.set_facecolor("white")
    ax.set_facecolor("white")

    # Reference lines from Paradigm Swarm Scaling Laws (SL03) & #1 Leaderboard
    refs = [
        (898, "#6b7280", "--", r"Paradigm SL03 Arch A ceiling (898 @ \$279; 6 stalled legs / \$112)", y_fn(898) - 0.03),
        (879, "#d97706", "--", None, None),
        (877, "#b45309", ":", r"Paradigm SL03 Arch B (879 @ \$471 · 877 final)", y_fn(877) - 0.04),
    ]
    for cyc, col, ls, lbl, ly_pos in refs:
        yy = y_fn(cyc)
        ax.axhline(yy, color=col, linestyle=ls, linewidth=1.25, alpha=0.85, zorder=2)
        if lbl:
            ax.text(
                0.015, ly_pos, lbl,
                transform=ax.get_yaxis_transform(),
                fontsize=8.6, color=col, fontweight="bold", va="bottom",
            )

    # Highlight Paradigm #1 floor band at top
    ax.axhline(y_fn(865), color="#dc2626", linestyle="-.", linewidth=1.0, alpha=0.35, zorder=1)
    ax.text(
        0.985, y_fn(865) - 0.03,
        "Asymptote: Paradigm #1 = 855 cycles (@Actaru5)",
        transform=ax.get_yaxis_transform(),
        ha="right", va="bottom", fontsize=8.5, color="#dc2626", fontweight="bold",
    )

    # Plot live cross-provider swarm curve (Claude Opus 5.5 + Antigravity Gemini 4 Neon)
    # Include the explicit 1,005 backtrack step at x=0.5 between 964 (x=0) and 938 (x=1)
    lx = [0, 0.5] + [p["step"] for p in live_pts[1:]]
    ly = [y_fn(964), y_fn(1005)] + [y_fn(p["cycles"]) for p in live_pts[1:]]
    ax.step(lx, ly, where="post", color="#111827", linewidth=2.3,
            label="Starling v0.4.0 Live Cross-Provider Swarm (Opus 5.5 + Gemini 4 Neon: 964 → 1,005 → 884)", zorder=4)

    # Plot clean-reset code-only amnesia escape (884 -> 883 -> 882)
    if amnesia_pts:
        last_live = live_pts[-1]
        ax_x = [last_live["step"]] + [p["step"] for p in amnesia_pts] + [128]
        ax_y = [y_fn(last_live["cycles"])] + [y_fn(p["cycles"]) for p in amnesia_pts] + [y_fn(amnesia_pts[-1]["cycles"])]
        ax.step(ax_x, ax_y, where="post", color="#16a34a", linewidth=2.8,
                label="Starling v0.4.1 Clean-Reset code-only Amnesia Escape (884 → 882 via STRIDE=3 mod-2³² inv3)", zorder=5)
        # Shaded gain above Arch A ceiling (898)
        fill_x = [p["step"] for p in frontier if p["cycles"] <= 898] + [128]
        fill_y = [y_fn(p["cycles"]) for p in frontier if p["cycles"] <= 898] + [y_fn(882)]
        ax.fill_between(fill_x, fill_y, y_fn(898), step="post", color="#16a34a", alpha=0.10, zorder=2)

    # Key annotated milestones (collision-free)
    annotations = [
        (0, 964, "1. Start: 964\n(E2 8-leg taper)", (10, 18), "#111827"),
        (0.5, 1005, "2. Backtrack: 1,005\nSubtree pair-blocks\n(floor 948 → 890)", (14, 14), "#111827"),
        (2, 908, "3. Fast climb: 908\n(@harrier, ACCEPT)", (12, -26), "#111827"),
        (36, 900, "4. Predicated-store: 900\n(@peregrine, ACCEPT)", (-12, 24), "#111827"),
        (52, 891, "5. Beats SL03 Arch A: 891\n(@peregrine)", (10, 22), "#111827"),
        (73, 888, "6. specpair: 888\n(@merlin)", (-4, -30), "#111827"),
        (86, 884, "7. Live plateau: 884\n(@agy-hash, 99.4% util)", (-6, 26), "#111827"),
    ]
    for x, c, txt, offset, col in annotations:
        ax.plot(x, y_fn(c), marker="o", markersize=6.2, markerfacecolor="white",
                markeredgewidth=1.9, color=col, zorder=6)
        ax.annotate(
            txt, xy=(x, y_fn(c)), xytext=offset, textcoords="offset points",
            fontsize=8.2, fontweight="bold", color=col,
            arrowprops=dict(arrowstyle="-", color="#9ca3af", lw=0.9),
            bbox=dict(boxstyle="round,pad=0.2", fc="white", ec="none", alpha=0.82),
        )

    # Final star at 882
    final_p = amnesia_pts[-1]
    ax.plot(final_p["step"], y_fn(final_p["cycles"]), marker="*", markersize=16,
            color="#16a34a", zorder=7)
    ax.annotate(
        "8. Amnesia Escape: 882\n(STRIDE=3 mod-2³² inv3)\n167.50× · 16/16 seeds",
        xy=(final_p["step"], y_fn(final_p["cycles"])),
        xytext=(-138, -42), textcoords="offset points",
        fontsize=8.8, fontweight="bold", color="#15803d",
        arrowprops=dict(arrowstyle="->", color="#16a34a", lw=1.2),
        bbox=dict(boxstyle="round,pad=0.3", fc="#f0fdf4", ec="#16a34a", lw=1.0),
    )

    # Axes & ticks (exact SL03 ln(cycles - 855) spacing)
    ticks = [865, 870, 877, 879, 882, 890, 898, 920, 964, 1005, 1050]
    ax.set_yticks([y_fn(t) for t in ticks])
    ax.set_yticklabels([f"{t:,}" for t in ticks], fontsize=9, color="#374151")
    ax.invert_yaxis()
    ax.set_ylim(y_fn(1075), y_fn(861))
    ax.set_xlim(-3, 132)

    ax.grid(True, linestyle="-", alpha=0.16, color="#9ca3af")
    for sp in ("top", "right"):
        ax.spines[sp].set_color("#e5e7eb")
    for sp in ("left", "bottom"):
        ax.spines[sp].set_color("#cbd5e1")

    ax.set_xlabel("Optimization milestones in run order (Starling paradigm-855 · 129 evaluated checkpoints)",
                  fontsize=10, fontweight="bold", color="#111827", labelpad=8)
    ax.set_ylabel("Evaluated cycles (lower = better ↑)", fontsize=10, fontweight="bold", color="#111827", labelpad=8)

    fig.suptitle(
        "Starling v0.4.0/v0.4.1 vs Paradigm Swarm Scaling Laws (SL03) on Anthropic VLIW Challenge",
        fontsize=13.5, fontweight="bold", color="#111827", x=0.055, ha="left", y=0.97,
    )
    ax.set_title(
        "Cross-provider live swarm (Claude Opus 5.5 + Gemini 4 Neon) + clean-reset code-only amnesia escape · Verified 16-seed oracle",
        fontsize=9.3, color="#4b5563", loc="left", pad=10,
    )
    ax.legend(loc="lower right", frameon=True, facecolor="white", edgecolor="#e5e7eb", fontsize=8.4)

    fig.text(
        0.055, 0.01,
        "Data: bench/paradigm-vliw-climb/results.json (zero code spoilers) · Axis: ln(cycles - 855) matching Paradigm SL03 · "
        "Seeded from E2 8-leg taper (964); cold 1-leg control: 1,013.",
        fontsize=7.6, color="#6b7280",
    )

    plt.tight_layout(rect=[0.01, 0.03, 0.99, 0.93])
    OUT_PNG.parent.mkdir(parents=True, exist_ok=True)
    plt.savefig(OUT_PNG, dpi=200)
    plt.close(fig)
    print(f"Wrote {OUT_PNG}")


if __name__ == "__main__":
    main()
