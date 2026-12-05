"""Assemble "Swarm Riding for Dummies" (no subtitles).

Picture: one segment per shot, cut on the verified narration's beat boundaries (audio/beat_times.json),
taken from each chosen clip's src window; graphics overlaid; music ducked under the voice; -14 LUFS.

usage: python3 tools/assemble.py [--out out/final.mp4] [--plant "<what to break>"]
--plant makes a deliberately wrong copy for the judge's counterfactual probe (never the delivery).
"""
import argparse, json, subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILM = ROOT / "film"
W, H, FPS = 1080, 1920, 30
TAIL = 0.5

# Practical cut (script v2 r2). Sky takes come from gen/chosen.json (old v1 keys are mapped below);
# stage captures from captures/v3 (falling back to v2 previews until a v3 capture exists).
V3, V2 = ROOT / "captures" / "v3", ROOT / "captures" / "v2"
_chosen = json.loads((ROOT / "gen" / "chosen.json").read_text()) if (ROOT / "gen" / "chosen.json").exists() else {}
_v1 = {"m01": "m01", "m04": "m07", "m05": "m08", "m07": "m12", "m09": "m13"}  # v2 shot <- v1 chosen key (s01,s04,s05,s07,s08)
SHOTS = {k: _chosen.get(k) or _chosen.get(v) for k, v in _v1.items()}
SHOTS = {k: v for k, v in SHOTS.items() if v}
def _cap(name, fallback):
    f = V3 / name
    return {"src": str(f if f.exists() else fallback), "start": 0.0}
SHOTS.update({
    "c02": _cap("c1-stage-up.mp4", V2 / "b05-hud.mp4"),
    "c03": _cap("c2-goal.mp4", V2 / "b06-goal.mp4"),
    "c04": _cap("c3-explore.mp4", V2 / "b07-explore-apart.mp4"),
    "c05": _cap("c4-prove.mp4", V2 / "b05-hud.mp4"),
    "c06": _cap("c5-judge.mp4", V2 / "b09-judge-preview.mp4"),
    "c08": _cap("c6-ask.mp4", V2 / "b10-help-handoff.mp4"),
    "c09": _cap("c8-replay.mp4", V2 / "b13-replay.mp4"),
})
# beat -> list of (shot, weight). Two-shot beats split their span by weight.
PLAN = {"b01": [("m01", 1)], "b02": [("c02", 1)], "b03": [("c03", 1)], "b04": [("c04", 0.55), ("m04", 0.45)],
        "b05": [("m05", 0.25), ("c05", 0.75)], "b06": [("c06", 1)], "b07": [("m07", 1)], "b08": [("c08", 1)],
        "b09": [("c09", 0.6), ("m09", 0.4)]}
# Overlays: gen/gfx/overlays.json, written by the graphics owner: [{"name": "card2", "file": "card2.mov", "at": 2.6}, ...]
# (absolute seconds on the narration timeline). Without it, only the three v1 graphics are placed.
_ov = ROOT / "gen" / "gfx" / "overlays.json"
OVERLAYS = json.loads(_ov.read_text()) if _ov.exists() else [
    {"name": "title", "file": "title.mov", "at": 2.6},
    {"name": "pairs", "file": "pairs.mov", "beat": "b04", "off": 0.35},
    {"name": "solve", "file": "solve.mov", "beat": "b07", "off": 0.2}]


def sh(cmd):
    subprocess.run(cmd, check=True)


def probe_dur(f):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)]).decode())


def timeline():
    beats = json.loads((FILM / "audio" / "beat_times.json").read_text())
    total = beats[-1]["end"] + TAIL
    out = []
    for i, b in enumerate(beats):
        a = 0.0 if i == 0 else b["start"]
        e = beats[i + 1]["start"] if i + 1 < len(beats) else total
        parts = PLAN[b["id"]]; wsum = sum(w for _, w in parts); t = a
        for sid, w in parts:
            d = (e - a) * w / wsum
            out.append((sid, t, d)); t += d
    return beats, total, out


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--out", default=str(ROOT / "out" / "final.mp4"))
    ap.add_argument("--plant", default=""); a = ap.parse_args()
    beats, total, tl = timeline(); bt = {b["id"]: b for b in beats}
    build = ROOT / "out" / "build"; build.mkdir(parents=True, exist_ok=True)
    # frame-exact boundaries from t=0 so picture never drifts against the narration
    edges = [round(t * FPS) for _, t, _ in tl] + [round(total * FPS)]
    segs = []
    for k, (sid, t, d) in enumerate(tl):
        n = edges[k + 1] - edges[k]; s = SHOTS[sid]; src = Path(s["src"])
        avail = probe_dur(src) - s["start"]; need = n / FPS
        # never freeze: a short source is slowed just enough (setpts) rather than held on a still
        slow = max(1.0, need / max(avail - 0.05, 0.1))
        vf = (f"setpts={slow:.4f}*PTS,scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},fps={FPS},setsar=1")
        seg = build / f"seg_{k:02d}_{sid}.mp4"
        sh(["ffmpeg", "-v", "error", "-y", "-ss", f"{s['start']:.3f}", "-i", str(src), "-vf", vf, "-frames:v", str(n), "-an",
            "-c:v", "libx264", "-crf", "14", "-preset", "medium", "-pix_fmt", "yuv420p", str(seg)])
        segs.append(seg)
        print(f"{sid:4s} {t:6.2f}+{d:5.2f}s  frames={n}  slow={slow:.2f}  {src.name}")
    (build / "concat.txt").write_text("".join(f"file '{x}'\n" for x in segs))
    pic = build / "picture.mp4"
    sh(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(build / "concat.txt"), "-c", "copy", str(pic)])

    # graphics
    gfx_dir = ROOT / "gen" / "gfx"
    inputs, chain, last = ["-i", str(pic)], [], "0:v"
    for i, g in enumerate(OVERLAYS, start=1):
        name = g["name"]; f = gfx_dir / g["file"]
        if a.plant and name == "solve":
            f = gfx_dir / "solve_planted.mov"
        at = g["at"] if "at" in g else bt[g["beat"]]["start"] + g["off"]
        # Pad with transparent frames from t=0 instead of -itsoffset: with -itsoffset, overlay dropped the first
        # ~8 frames of any graphic starting mid-film (cards popped in 0.3 s late with no fade-in; hone, judge #8710).
        inputs += ["-i", str(f)]
        chain.append(f"[{i}:v]format=yuva444p,tpad=start_duration={at:.3f}:color=black@0[g{i}]")
        chain.append(f"[{last}][g{i}]overlay=0:0:eof_action=pass[v{i}]"); last = f"v{i}"
    vo, music = FILM / "audio" / "vo.mp3", FILM / "audio" / "music.mp3"
    # Audio is mixed in its OWN pass to a WAV. Mixed in the same filter graph as the ten overlay
    # inputs, ffmpeg dropped ~3 s of AAC packets three times (judge #8710: words cut from the VO).
    wav = build / "mix.wav"
    sh(["ffmpeg", "-v", "error", "-y", "-i", str(vo), "-i", str(music), "-filter_complex",
        f"[0:a]aresample=48000,asplit=2[vo][key];"
        f"[1:a]aresample=48000,volume=0.45,afade=t=out:st={total - 1.2:.2f}:d=1.2[mus];"
        f"[mus][key]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=600[duck];"
        f"[vo][duck]amix=inputs=2:duration=first:normalize=0,apad,atrim=0:{total:.3f},loudnorm=I=-14:TP=-1.5:LRA=11[aout]",
        "-map", "[aout]", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(wav)])
    nv = len(OVERLAYS) + 1
    inputs += ["-i", str(wav)]
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    sh(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";".join(chain),
        "-map", f"[{last}]", "-map", f"{nv}:a", "-af", "aresample=async=1:first_pts=0", "-t", f"{total:.3f}",
        "-c:v", "libx264", "-profile:v", "high", "-crf", "18", "-preset", "slow", "-maxrate", "12M", "-bufsize", "24M",
        "-pix_fmt", "yuv420p", "-r", str(FPS), "-g", "60", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", a.out])
    # Gate: the delivered audio must be continuous (no packet gap > 25 ms).
    pts = [float(l.strip().rstrip(",")) for l in subprocess.check_output(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "packet=pts_time", "-of", "csv=p=0", a.out]).decode().splitlines() if l.strip()]
    gaps = [(round(x, 2), round(y, 2)) for x, y in zip(pts, pts[1:]) if y - x > 0.025]
    if gaps:
        raise SystemExit(f"audio gaps in {a.out}: {gaps[:5]}")
    print("wrote", a.out, f"{total:.2f}s")


if __name__ == "__main__":
    main()
