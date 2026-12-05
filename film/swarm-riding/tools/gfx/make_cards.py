"""Command-card overlays for script v2 (final-v2.md): one ProRes 4444 alpha .mov per card.

Look (after Railway / Giga install snippets on Mobbin): dark rounded pill, light monospace command (no `$`: it costs
the 2 characters that let the longest commands fit 2 lines at 34 px), flags in cobalt, quoted args in copper; a small copper step chip ("1".."6") above the pill's left edge.
Everything lives in the TOP FIFTH (y < 384). Monospace >= 34 px; long commands wrap on token boundaries, 2 lines max.
Fade in 0.2 s, hold, fade out 0.2 s.

usage:
  python3 tools/gfx/make_cards.py                      # durations from film/audio/beat_times.json (snap to beats)
  python3 tools/gfx/make_cards.py --dur b02=6.5 ...    # explicit seconds (before re-narration)
  python3 tools/gfx/make_cards.py --only b05 --still   # one PNG per card for review, no .mov
Writes gen/gfx/card_<beat>.mov and gen/gfx/cards.json: [{name, beat, at, dur}] (at = absolute seconds for overlay).
"""
import argparse, json, math, subprocess, sys
sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent))
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "gen/gfx"; OUT.mkdir(parents=True, exist_ok=True)
W, H, FPS = 1080, 1920, 30
TOP = H // 5                     # 384: the card must sit above this
MONO = "/System/Library/Fonts/SFNSMono.ttf"
SANS_B = str(ROOT / "gen/fonts/GoogleSansFlex-800.ttf")
CREAM = (246, 239, 226); COPPER = (232, 150, 84); COBALT = (143, 178, 255); MUTED = (150, 144, 168)
PILL = (18, 16, 25)              # Flock Stage --sky (dark)
FADE, LEAD_IN, TAIL = 0.2, 0.15, 0.10   # card starts 0.15 s after the beat starts, ends 0.1 s after its last word

# beat -> (step chip or None, text, is_command). Exact text from script/final-v2.md.
CARDS = {
    "b02": ("1", './starling up --task "Make a 60-second film"', True),
    "b03": ("2", "PROJECT_ROOM.md → ##\u00a0Goal · ##\u00a0Finished\u00a0means", False),
    "b04": ("3", './starling ams explore @hone @riko --thread film -- "Draft the script"', True),
    "b05": ("4", './starling ams prove @hone @riko --thread film --candidate "<winner>" -- "Build it"', True),
    "b06": ("5", './starling ams judge @judge --thread film --check "<your test>" -- "Review the cut"', True),
    "b08": ("6", './starling ask --thread film -- "<what you need>"', True),
    "b09": (None, "Starling", False),
}

# cards that must not appear before their word is spoken (the name is the reveal)
WORD_ANCHOR = {"b09": "starling"}
# judge #8710 polish: step 5 stays up into beat 7; the closing name holds to the last frame (no fade-out)
END_AT = {"b06": 39.9, "b09": "film_end"}
NO_FADE_OUT = {"b09"}

def film_end(bt):
    """Last beat end + assemble.py's TAIL, read from that file so the two never drift apart."""
    import re
    tail = float(re.search(r"^TAIL\s*=\s*([0-9.]+)", (ROOT / "tools/assemble.py").read_text(), re.M).group(1))
    return max(b["end"] for b in bt.values()) + tail

def ease(t): return 0.5 - 0.5 * math.cos(math.pi * max(0.0, min(1.0, t)))

def mono(size, weight=b"Medium"):
    f = ImageFont.truetype(MONO, size); f.set_variation_by_name(weight); return f

def tokens(text):
    """Split on spaces but keep quoted strings whole, so wrapping never breaks inside "..."."""
    out, cur, q = [], "", False
    for ch in text:
        if ch == '"': q = not q
        if ch == " " and not q:
            if cur: out.append(cur); cur = ""
        else: cur += ch
    if cur: out.append(cur)
    return out

def colour(tok, is_cmd):
    if not is_cmd: return CREAM
    if tok.startswith('"'): return COPPER
    if tok.startswith("--"): return COBALT
    return CREAM

def wrap(toks, font, maxw, prefix_w):
    """Greedy wrap; prefer to break before a --flag so each line reads as a unit."""
    lines, cur = [], []
    sp = font.getlength(" ")
    def width(ts, first): return (prefix_w if first else 0) + sum(font.getlength(t) for t in ts) + sp * max(0, len(ts) - 1)
    for t in toks:
        if cur and width(cur + [t], not lines) > maxw:
            # move a dangling flag down with its value
            if cur[-1].startswith("--") and len(cur) > 1:
                lines.append(cur[:-1]); cur = [cur[-1], t]
            else:
                lines.append(cur); cur = [t]
        else:
            cur.append(t)
    if cur: lines.append(cur)
    return lines

def layout(text, is_cmd):
    """Largest size from 40 down to 34 that fits in 2 lines; raise if impossible (fail loudly, never shrink below 34)."""
    x0, x1 = 24, W - 24; pad = 30
    for size in range(40, 33, -1):   # cap 40 so the cards read as one set (34..40 px)
        f = mono(size)
        prefix = 0   # no "$": at 34 px the prove/judge commands only fit 2 lines without it; "./" marks a command
        lines = wrap(tokens(text), f, (x1 - x0) - 2 * pad, prefix)
        if len(lines) <= 2:
            return f, lines, prefix, (x0, x1, pad)
    raise SystemExit(f"card does not fit in 2 lines at 34 px: {text!r}")

def card_image(step, text, is_cmd, alpha=1.0, rise=0):
    big = text == "Starling"
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    if big:
        f = ImageFont.truetype(SANS_B, 84); lines = [[text]]; prefix = 0; x0, x1, pad = 0, 0, 0
        lh = 96
    else:
        f, lines, prefix, (x0, x1, pad) = layout(text, is_cmd)
        lh = int(f.size * 1.42)
    chip_d = 52
    y0 = 56 + rise
    head = (chip_d + 14) if step else 0          # step chip is a header row INSIDE the pill (no clash with stage HUD)
    ph = head + lh * len(lines) + 2 * (pad - 8)
    y_chip = y0 + pad - 8
    if big:
        tw = f.getlength(text); x0, x1 = int((W - tw) / 2 - 48), int((W + tw) / 2 + 48); ph = 132
    assert y0 + ph < TOP, f"card leaves the top fifth: bottom={y0 + ph}"
    a = int(255 * alpha)
    # soft shadow so the pill separates from bright sky or busy UI
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 0)); ImageDraw.Draw(sh).rounded_rectangle(
        [x0, y0 + 6, x1, y0 + ph + 6], radius=26, fill=(4, 2, 10, int(110 * alpha)))
    im = Image.alpha_composite(im, sh.filter(ImageFilter.GaussianBlur(14))); d = ImageDraw.Draw(im)
    d.rounded_rectangle([x0, y0, x1, y0 + ph], radius=26, fill=PILL + (int(248 * alpha),),
                        outline=(255, 255, 255, int(26 * alpha)), width=2)
    if step:
        cx = x0 + pad
        d.ellipse([cx, y_chip, cx + chip_d, y_chip + chip_d], fill=COPPER + (a,))
        cf = ImageFont.truetype(SANS_B, 36); tw = d.textlength(step, font=cf)
        d.text((cx + (chip_d - tw) / 2, y_chip + chip_d / 2), step, font=cf, fill=PILL + (a,), anchor="lm")
        sf = mono(28, b"Semibold"); d.text((cx + chip_d + 16, y_chip + chip_d / 2), f"STEP {step} OF 6", font=sf, fill=MUTED + (a,), anchor="lm")
    if big:
        d.text((W / 2, y0 + ph / 2), text, font=f, fill=CREAM + (a,), anchor="mm")
        return im
    sp = f.getlength(" ")
    for li, line in enumerate(lines):
        y = y0 + head + (pad - 8) + lh * li + lh / 2
        x = x0 + pad
        for t in line:
            d.text((x, y), t, font=f, fill=colour(t, is_cmd) + (a,), anchor="lm"); x += f.getlength(t) + sp
    return im

def render(beat, dur, still=False, fade_out=True):
    step, text, is_cmd = CARDS[beat]
    if still:
        p = OUT / f"card_{beat}.png"; card_image(step, text, is_cmd).save(p); return p
    seq = OUT / f"card_{beat}"; seq.mkdir(exist_ok=True)
    for old in seq.glob("*.png"): old.unlink()
    n = max(1, round(dur * FPS))
    for i in range(n):
        t = i / FPS
        al = min(ease(t / FADE), ease((dur - t) / FADE) if fade_out else 1.0)
        card_image(step, text, is_cmd, al, rise=int(10 * (1 - ease(t / FADE)))).save(seq / f"{i:04d}.png")
    out = OUT / f"card_{beat}.mov"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", str(seq / "%04d.png"),
                    "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", str(out)], check=True)
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--beats", default=str(ROOT / "film/audio/beat_times.json"))
    ap.add_argument("--dur", nargs="*", default=[], help="beat=seconds overrides, e.g. b02=6.5")
    ap.add_argument("--only", nargs="*", default=[])
    ap.add_argument("--still", action="store_true")
    a = ap.parse_args()
    which = a.only or list(CARDS)
    if a.still:
        for b in which: print(render(b, 0, still=True))
        return
    over = {k: float(v) for k, v in (x.split("=") for x in a.dur)}
    bt = {b["id"]: b for b in json.loads(Path(a.beats).read_text())} if Path(a.beats).exists() else {}
    manifest = []
    for b in which:
        if b in over:
            at = bt[b]["start"] + LEAD_IN if b in bt else None; dur = over[b]
        elif b in bt and b in WORD_ANCHOR:
            from make_gfx import word_time
            at = word_time(WORD_ANCHOR[b], bt[b]["start"])[0] - 0.1; dur = bt[b]["end"] + TAIL - at
        elif b in bt:
            at = bt[b]["start"] + LEAD_IN; dur = bt[b]["end"] + TAIL - at
        else:
            raise SystemExit(f"no duration for {b}: pass --dur {b}=<s> or provide beat_times.json")
        if b in END_AT and b not in over:
            end = film_end(bt) if END_AT[b] == "film_end" else END_AT[b]; dur = end - at
        out = render(b, dur, fade_out=b not in NO_FADE_OUT)
        manifest.append({"name": out.stem, "beat": b, "at": round(at, 3) if at is not None else None, "dur": round(dur, 3)})
        print(out, f"{dur:.2f}s at {at}")
    if not a.only:
        (OUT / "cards.json").write_text(json.dumps(manifest, indent=1))
    else:   # merge into the existing manifest
        old = {m["beat"]: m for m in json.loads((OUT / "cards.json").read_text())} if (OUT / "cards.json").exists() else {}
        old.update({m["beat"]: m for m in manifest}); (OUT / "cards.json").write_text(json.dumps(list(old.values()), indent=1))
    write_overlays()

def write_overlays():
    """gen/gfx/overlays.json for tools/assemble.py: [{name, file, at}] with absolute narration seconds."""
    cards = json.loads((OUT / "cards.json").read_text()) if (OUT / "cards.json").exists() else []
    gt = json.loads((OUT / "gfx_timing.json").read_text()) if (OUT / "gfx_timing.json").exists() else {}
    ov = [{"name": c["name"], "file": f"{c['name']}.mov", "at": c["at"]} for c in cards if c["at"] is not None]
    ov += [{"name": k, "file": f"{k}.mov", "at": v["at"]} for k, v in gt.items()]
    ov.sort(key=lambda o: o["at"]); (OUT / "overlays.json").write_text(json.dumps(ov, indent=1)); print("overlays:", len(ov))

if __name__ == "__main__":
    main()
