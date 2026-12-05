"""Render the film's on-screen graphics as 1080x1920 RGBA PNG sequences (30 fps), then pack each as
ProRes 4444 .mov with alpha for ffmpeg overlay. No subtitles: only title and the two statistics.
`python3 tools/gfx/make_gfx.py sync` snaps them to film/audio/beat_times.json + vo_alignment.json (script v2)."""
import math, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
FONT_B = str(ROOT / "gen/fonts/GoogleSansFlex-800.ttf")
FONT_M = str(ROOT / "gen/fonts/GoogleSansFlex-500.ttf")
OUT = ROOT / "gen/gfx"; OUT.mkdir(parents=True, exist_ok=True)
W, H, FPS = 1080, 1920, 30
CREAM = (246, 239, 226); COPPER = (232, 150, 84); COBALT = (143, 178, 255)

def ease(t): return 0.5 - 0.5 * math.cos(math.pi * max(0, min(1, t)))

def scrimmed(img, top, bottom, alpha):
    """Soft dark band behind a graphic: beat 4's 11->33 sits over a busy inspector capture (unreadable with shadow only)."""
    s = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(s).rounded_rectangle([70, top, W - 70, bottom], radius=60, fill=(10, 8, 18, int(alpha * 0.8)))
    return Image.alpha_composite(s.filter(ImageFilter.GaussianBlur(26)), img)

def shadowed(layer_fn):
    """Draw text on a layer, add a soft dark shadow underneath for legibility over sky."""
    fg = Image.new("RGBA", (W, H), (0, 0, 0, 0)); layer_fn(ImageDraw.Draw(fg))
    a = fg.split()[3].filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.55))
    sh = Image.new("RGBA", (W, H), (8, 10, 24, 0)); sh.putalpha(a)
    return Image.alpha_composite(sh, fg)

ARROW_FONT = "/System/Library/Fonts/SFNS.ttf"  # Google Sans Flex has no U+2192

def centered(d, y, text, font, fill, alpha=255):
    """Centre a line; the arrow is drawn from a font that has it, at the same size."""
    parts = text.split("\u2192")
    af = ImageFont.truetype(ARROW_FONT, font.size)
    widths = [d.textlength(t, font=font) for t in parts]
    aw = d.textlength("\u2192", font=af)
    x = (W - sum(widths) - aw * (len(parts) - 1)) / 2
    for k, t in enumerate(parts):
        d.text((x, y), t, font=font, fill=fill + (alpha,)); x += widths[k]
        if k < len(parts) - 1:
            d.text((x, y + font.size * 0.02), "\u2192", font=af, fill=fill + (alpha,)); x += aw

def write(name, frames):
    seq = OUT / name; seq.mkdir(exist_ok=True)
    for i, im in enumerate(frames): im.save(seq / f"{i:04d}.png")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", str(seq / "%04d.png"),
                    "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", str(OUT / f"{name}.mov")], check=True)
    print(OUT / f"{name}.mov", len(frames))

CARD_BOTTOM = 330   # command cards (make_cards.py) own y < 330; everything here starts below it

def title(dur=1.9, y=470):
    f1 = ImageFont.truetype(FONT_B, 92); f2 = ImageFont.truetype(FONT_M, 64)   # subtitle 44 -> 64: was ~9 px at 360 w
    n = int(dur * FPS); fr = []
    for i in range(n):
        t = i / FPS; a = int(255 * min(ease(t / 0.35), ease((dur - t) / 0.35)))
        rise = int(18 * (1 - ease(t / 0.5)))
        def draw(d):
            centered(d, y + rise, "SWARM RIDING", f1, CREAM, a)
            centered(d, y + 118 + rise, "for dummies", f2, COPPER, a)
        # dark scrim: the title now sits over a busy Flock Stage capture, where a text shadow alone is unreadable
        scrim = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(scrim).rounded_rectangle([90, y - 40 + rise, W - 90, y + 230 + rise], radius=60, fill=(10, 8, 18, int(a * 0.78)))
        fr.append(Image.alpha_composite(scrim.filter(ImageFilter.GaussianBlur(28)), shadowed(draw)))
    write("title", fr)

def counter(name, a0, a1, label, dur, y=430, land=None):
    """Count a0 -> a1, finishing exactly at `land` seconds into the clip (default 1.6 s)."""
    land = 1.6 if land is None else land
    assert y > CARD_BOTTOM and 0.2 < land < dur, (y, land, dur)
    big = ImageFont.truetype(FONT_B, 150); lab = ImageFont.truetype(FONT_M, 40)
    n = int(dur * FPS); fr = []
    for i in range(n):
        t = i / FPS; alpha = int(255 * min(ease(t / 0.3), ease((dur - t) / 0.3)))
        v = a0 + (a1 - a0) * ease((t - (land - 1.0)) / 1.0)
        def draw(d):
            centered(d, y, f"{a0}%  →  {round(v)}%", big, CREAM, alpha)
            centered(d, y + 185, label, lab, COBALT, alpha)
        fr.append(scrimmed(shadowed(draw), y - 30, y + 255, alpha))
    write(name, fr)

def bar(name, a0, a1, dur, y=430, land=None, hold_until=None):
    """Hold a0, then jump so a1 is reached exactly at `land` seconds into the clip (the spoken "seventy-eight")."""
    land = dur * 0.62 + 0.8 if land is None else land
    assert y > CARD_BOTTOM and 0.7 < land < dur, (y, land, dur)
    big = ImageFont.truetype(FONT_B, 130); lab = ImageFont.truetype(FONT_M, 38)
    n = int(dur * FPS); fr = []; bx, bw, bh = 160, W - 320, 22
    for i in range(n):
        t = i / FPS; alpha = int(255 * min(ease(t / 0.3), ease((dur - t) / 0.3)))
        # the bar sits at a0 while "thirty-five percent" is spoken, then jumps to a1 on "seventy-eight"
        j0 = max(land - 0.6, hold_until if hold_until is not None else -1)   # never move off a0 while a0 is being spoken
        jump = ease((t - j0) / max(land - j0, 1 / FPS)); v = a0 + (a1 - a0) * jump
        def draw(d):
            centered(d, y, f"{round(v)}%", big, COPPER if jump > 0.5 else CREAM, alpha)
            d.rounded_rectangle([bx, y + 170, bx + bw, y + 170 + bh], radius=11, fill=(255, 255, 255, int(alpha * 0.22)))
            d.rounded_rectangle([bx, y + 170, bx + int(bw * v / 100), y + 170 + bh], radius=11, fill=COPPER + (alpha,))
            centered(d, y + 215, "23 hardest math research problems solved", lab, COBALT, alpha)
            centered(d, y + 265, "no plan  →  with the rules" if jump > 0.5 else "swarm with no plan", lab, CREAM, int(alpha * 0.85))
        fr.append(scrimmed(shadowed(draw), y - 30, y + 330, alpha * 0.75))
    write(name, fr)

def word_time(word, after=0.0):
    """Start/end seconds of the first spoken `word` at or after `after`, from the ElevenLabs character alignment."""
    import json, re
    al = json.loads((ROOT / "film/audio/vo_alignment.json").read_text())["alignment"]
    s = "".join(al["characters"]).lower(); st = al["character_start_times_seconds"]; en = al["character_end_times_seconds"]
    for m in re.finditer(re.escape(word.lower()), s):
        if st[m.start()] >= after: return st[m.start()], en[m.end() - 1]
    raise SystemExit(f"word {word!r} not found after {after:.2f}s in vo_alignment.json")

def sync():
    """Snap title/pairs/solve to the current narration (beat_times.json + vo_alignment.json) and write
    gen/gfx/gfx_timing.json {name: {at, dur, land_abs}} for the assembler's GFX overlay times."""
    import json
    bt = {b["id"]: b for b in json.loads((ROOT / "film/audio/beat_times.json").read_text())}
    timing = {}
    # title over beat 2 (below the step-1 card), ~1.9 s, never before 3.0 s (no title card in 0-3 s)
    at = max(3.0, bt["b02"]["start"] + 0.3); title(1.9); timing["title"] = {"at": round(at, 3), "dur": 1.9}
    # 11 -> 33 on beat 4: 33 lands on "tripled"; visible until the beat ends
    b = bt["b04"]; at = word_time("copying", b["start"])[0] - 0.15; ws, _ = word_time("tripled", b["start"])
    dur = b["end"] + 0.1 - at; counter("pairs", 11, 33, "agent pairs giving the same wrong answer", dur, land=ws - at)
    timing["pairs"] = {"at": round(at, 3), "dur": round(dur, 3), "land_abs": round(ws, 3)}
    # 35 -> 78 on beat 7: 78 lands on the onset of "seventy-eight"
    b = bt["b07"]; at = b["start"] + 0.15; ws, _ = word_time("seventy-eight", b["start"])
    _, e35 = word_time("thirty-five", b["start"])
    dur = b["end"] + 0.1 - at; bar("solve", 35, 78, dur, land=ws - at, hold_until=e35 - at)
    bar("solve_planted", 35, 87, dur, land=ws - at, hold_until=e35 - at)   # judge's counterfactual copy only, never the delivery
    timing["solve"] = {"at": round(at, 3), "dur": round(dur, 3), "land_abs": round(ws, 3)}
    (OUT / "gfx_timing.json").write_text(json.dumps(timing, indent=1)); print(timing)

if __name__ == "__main__":
    what = sys.argv[1:] or ["title", "pairs", "solve"]
    if "sync" in what: sync(); sys.exit()
    if "title" in what: title()
    if "pairs" in what: counter("pairs", 11, 33, "agent pairs giving the same wrong answer", 3.4)
    if "solve" in what: bar("solve", 35, 78, 8.6)
    if "solve_planted" in what: bar("solve_planted", 35, 87, 8.6)
