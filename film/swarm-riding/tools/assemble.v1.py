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

# shot -> (source mp4, src start seconds). Sky clips are filled in by choose(); captures are riko's v2.
CAP = ROOT / "captures" / "v2"
SHOTS = json.loads((ROOT / "gen" / "chosen.json").read_text()) if (ROOT / "gen" / "chosen.json").exists() else {}
SHOTS.update({
    "c03": {"src": str(CAP / "b03-flock.mp4"), "start": 0.0},
    "c05": {"src": str(CAP / "b05-hud.mp4"), "start": 0.0},
    "c06": {"src": str(CAP / "b06-goal.mp4"), "start": 0.0},
    "c07": {"src": str(CAP / "b07-explore-apart.mp4"), "start": 0.0},
    "c09": {"src": str(ROOT / "captures" / "final" / "b09-judge.mp4") if (ROOT / "captures" / "final" / "b09-judge.mp4").exists()
            else str(CAP / "b09-judge-preview.mp4"), "start": 0.0},
    "c10": {"src": str(CAP / "b10-help-handoff.mp4"), "start": 0.0},
    "c13": {"src": str(ROOT / "captures" / "final" / "b13-replay.mp4") if (ROOT / "captures" / "final" / "b13-replay.mp4").exists()
            else str(CAP / "b13-replay.mp4"), "start": 0.0},
})
# beat -> list of (shot, weight). Two-shot beats split their span by weight.
PLAN = {"b01": [("m01", 1)], "b02": [("m02", 1)], "b03": [("c03", 1)], "b04": [("m04", 1)], "b05": [("c05", 1)],
        "b06": [("c06", 1)], "b07": [("m07", 1), ("c07", 1)], "b08": [("m08", 1)], "b09": [("c09", 1)],
        "b10": [("c10", 1)], "b11": [("m11", 1)], "b12": [("m12", 1)], "b13": [("c13", 0.62), ("m13", 0.38)]}
# graphic -> (beat it rides, offset seconds into that beat or absolute 'at')
GFX = {"title": {"at": 3.2}, "pairs": {"beat": "b04", "off": 0.35}, "solve": {"beat": "b12", "off": 0.2}}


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
    for i, (name, g) in enumerate(GFX.items(), start=1):
        f = gfx_dir / f"{name}.mov"
        if a.plant and name == "solve":
            f = gfx_dir / "solve_planted.mov"
        at = g["at"] if "at" in g else bt[g["beat"]]["start"] + g["off"]
        inputs += ["-itsoffset", f"{at:.3f}", "-i", str(f)]
        chain.append(f"[{last}][{i}:v]overlay=0:0:eof_action=pass[v{i}]"); last = f"v{i}"
    vo, music = FILM / "audio" / "vo.mp3", FILM / "audio" / "music.mp3"
    nv = len(GFX) + 1
    inputs += ["-i", str(vo), "-i", str(music)]
    # music ducks under the voice (sidechain), then the mix is normalised to -14 LUFS
    audio = (f"[{nv}:a]aresample=48000,asplit=2[vo][key];"
             f"[{nv + 1}:a]aresample=48000,volume=0.45,afade=t=out:st={total - 1.2:.2f}:d=1.2[mus];"
             f"[mus][key]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=600[duck];"
             f"[vo][duck]amix=inputs=2:duration=first:normalize=0,apad,atrim=0:{total:.3f},loudnorm=I=-14:TP=-1.5:LRA=11[aout]")
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    sh(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";".join(chain) + ";" + audio,
        "-map", f"[{last}]", "-map", "[aout]", "-t", f"{total:.3f}",
        "-c:v", "libx264", "-profile:v", "high", "-crf", "18", "-preset", "slow", "-maxrate", "12M", "-bufsize", "24M",
        "-pix_fmt", "yuv420p", "-r", str(FPS), "-g", "60", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", a.out])
    print("wrote", a.out, f"{total:.2f}s")


if __name__ == "__main__":
    main()
