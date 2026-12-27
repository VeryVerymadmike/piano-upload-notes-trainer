"""Add a song to Piano Guide from a YouTube link or a video/audio file.

    ./add-song "https://www.youtube.com/watch?v=..."
    ./add-song ~/Movies/lesson.mov --title "My Song"

What it does, in order:
  1. gets the sound (downloads it, or reads the file)
  2. if other instruments or singing are playing, keeps only the piano
  3. turns the piano into notes
  4. lesson (the default): finds the beat and the bars, puts the notes on the beat, works out
     hands and fingers, cuts the song into 2-bar training parts and checks each bar by ear
     (tools/lesson.py); or easy: one note per hand; or full: every note as heard
  5. writes songs/<name>.js and songs/<name>.m4a, and adds the song to songs/list.js

For a lesson video, --start and --end keep only the part where the teacher plays the piece through.

Run it with the Python that has the tools installed (the ./add-song launcher does that).
Downloads and half-finished work are kept in ~/piano-guide/work, so running a song again
with other settings skips the slow steps.
"""

import argparse
import contextlib
import functools
import json
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
SONGS = APP / "songs"
HOME = Path(os.environ.get("PIANO_GUIDE_HOME", Path.home() / "piano-guide"))
WORK = HOME / "work"

NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")

# ---- Making a song easy -------------------------------------------------------------------
SPLIT_MIDI = 60  # below middle C = left hand (the app uses the same split)
LH_LOW = 48  # the left hand is moved into C3-B3
RH_LOW, RH_HIGH = 60, 84  # the right hand into C4-C6
MOMENT_MS = 40  # notes starting this close together are one chord
GHOST_VEL = 25  # quieter than this is noise
GHOST_MS = 50  # shorter than this is a blip
RETRIGGER_MS = 30  # a key "pressed again" this soon after it ended, and much quieter (below), is the same held note
RETRIGGER_VEL = 0.6
CHECK_BELOW = 0.75  # a bar whose notes match the sound less than this is worth checking by ear
MELODY_VEL = 5  # the melody is played loudest: it is the highest of the notes this close to the loudest one
HOLD_GAP_MS = 35  # a note is let go this long before the hand's next one
HOLD_MAX_MS = 3000  # a longer wait than this is a real pause, not a held note
VEL = {"L": 85, "R": 100}  # the melody a little louder than the bass


def note_name(midi):
    return f"{NAMES[midi % 12]}{midi // 12 - 1}"


def drop_ghosts(raw):
    """Removes what the transcriber heard but nobody played: a held key heard twice, noise, blips."""
    last = {}  # key -> its latest note
    out = []
    for n in sorted(raw, key=lambda n: (n["startMs"], n["midi"])):
        prev = last.get(n["midi"])
        if prev and n["startMs"] - prev["endMs"] <= RETRIGGER_MS and n["vel"] < RETRIGGER_VEL * prev["vel"]:
            prev["endMs"] = max(prev["endMs"], n["endMs"])
            continue
        n = dict(n)
        last[n["midi"]] = n
        out.append(n)
    return [n for n in out if n["vel"] >= GHOST_VEL and n["endMs"] - n["startMs"] >= GHOST_MS]


def simplify(raw, min_gap=160):
    """One note per hand: the lowest note as the bass, the highest loud note as the melody.

    Every note keeps its exact start time, so the guide stays in step with the recording.
    min_gap is the shortest time between two notes of one hand, in milliseconds; fast runs,
    tremolos and broken octaves are thinned to that.
    Checked against a hand-made song: same left hand for 9 notes in 10,
    same right hand for 3 in 4.
    """
    moments = []
    for n in drop_ghosts(raw):
        if moments and n["startMs"] - moments[-1][0]["startMs"] <= MOMENT_MS:
            moments[-1].append(n)
        else:
            moments.append([n])

    hands = {"L": [], "R": []}
    for chord in moments:
        low = [n for n in chord if n["midi"] < SPLIT_MIDI]
        high = [n for n in chord if n["midi"] >= SPLIT_MIDI]
        if low:
            pick = min(low, key=lambda n: n["midi"])
            midi = LH_LOW + pick["midi"] % 12
            hands["L"].append({"midi": midi, "startMs": pick["startMs"], "endMs": max(n["endMs"] for n in low)})
        if high:
            loudest = max(n["vel"] for n in high)
            loud = {n["midi"]: n for n in high if n["vel"] >= loudest - MELODY_VEL}
            midi = max(loud)
            while midi - 12 in loud:  # a melody doubled in octaves: play the lower one
                midi -= 12
            pick = loud[midi]
            while midi > RH_HIGH:
                midi -= 12
            hands["R"].append({"midi": midi, "startMs": pick["startMs"], "endMs": max(n["endMs"] for n in high)})

    out = []
    for hand, line in hands.items():
        kept = []
        for n in line:
            if kept:
                gap = n["startMs"] - kept[-1]["startMs"]
                same_note = n["midi"] % 12 == kept[-1]["midi"] % 12  # the same key, or its octave
                if gap < min_gap or (same_note and gap < min_gap * 2):
                    kept[-1]["endMs"] = max(kept[-1]["endMs"], n["endMs"])
                    continue
            kept.append(n)
        for i, n in enumerate(kept):
            if i + 1 < len(kept):
                nxt = kept[i + 1]["startMs"]
                release = nxt - HOLD_GAP_MS
                end = release if nxt - n["startMs"] <= HOLD_MAX_MS else min(n["endMs"], release)
            else:
                end = n["endMs"]
            out.append(
                {
                    "midi": n["midi"],
                    "note": note_name(n["midi"]),
                    "startMs": n["startMs"],
                    "endMs": max(end, n["startMs"] + 60),
                    "vel": VEL[hand],
                }
            )
    return sorted(out, key=lambda n: (n["startMs"], n["midi"]))


# ---- Small helpers ------------------------------------------------------------------------
def say(msg):
    print(msg, flush=True)


class Step:
    """Prints "  name ... 3.2s" around a slow step."""

    def __init__(self, name):
        self.name = name

    def __enter__(self):
        self.t = time.time()
        print(f"  {self.name} ...", end=" ", flush=True)
        return self

    def __exit__(self, exc_type, *_):
        print("failed" if exc_type else f"{time.time() - self.t:.1f}s", flush=True)


def run(cmd):
    res = subprocess.run([str(c) for c in cmd], capture_output=True, text=True)
    if res.returncode:
        tail = (res.stderr or res.stdout).strip().splitlines()[-6:]
        raise SystemExit("\n" + "\n".join(tail) + f"\n\nThis step failed: {Path(str(cmd[0])).name}")
    return res.stdout


def slugify(text):
    text = unicodedata.normalize("NFC", text).lower()
    return re.sub(r"[^\w]+", "-", text, flags=re.UNICODE).strip("-_")[:60].strip("-_")


def tidy_title(title):
    """YouTube titles carry extras: "Song (Piano Tutorial) [Synthesia] | Channel"."""
    short = re.sub(r"\s*[\(\[\{【].*?[\)\]\}】]", "", title)
    short = re.split(r"\s+[|｜]\s+", short)[0]
    short = re.sub(r"\s+", " ", short).strip(" -–—|")
    return short if len(short) >= 3 else title.strip()


def load_json(path, default):
    try:
        return json.loads(Path(path).read_text())
    except (OSError, ValueError):
        return default


# ---- 1. Get the sound ---------------------------------------------------------------------
def fetch(source, redo, browser=None):
    """Returns (work folder, the downloaded or given media file, a title, where it came from)."""
    WORK.mkdir(parents=True, exist_ok=True)

    if not re.match(r"https?://", source):
        path = Path(source).expanduser().resolve()
        if not path.is_file():
            raise SystemExit(f"Can't find the file: {path}")
        work = WORK / f"file-{slugify(path.stem) or 'song'}-{path.stat().st_size}"
        work.mkdir(exist_ok=True)
        return work, path, path.stem.replace("_", " ").strip(), None

    index_path = WORK / "links.json"
    index = load_json(index_path, {})
    known = index.get(source)
    if known and not redo and Path(known["file"]).is_file():
        say("  download ... already have it")
        return Path(known["file"]).parent, Path(known["file"]), known["title"], source

    cmd = [sys.executable, "-m", "yt_dlp", "--no-playlist", "--no-warnings", "-f", "bestaudio/best"]
    if not shutil.which("deno") and shutil.which("node"):
        cmd += ["--js-runtimes", "node"]  # YouTube needs a JavaScript engine; yt-dlp only looks for deno by itself
    if browser:
        cmd += ["--cookies-from-browser", browser]
    cmd += ["-o", f"{WORK}/%(extractor)s-%(id)s/source.%(ext)s", "--print", "after_move:%(.{title,filepath})j", source]
    with Step("download"):
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode and re.search(r"not a bot|Sign in to confirm", res.stderr):
            raise SystemExit(
                "\nYouTube wants proof that you're not a robot before it gives this video.\n"
                "Try again in a few minutes, or let the download use the YouTube sign-in of your browser:\n"
                f'  ./add-song --browser chrome "{source}"     (or safari, firefox, edge)'
            )
        if res.returncode:
            raise SystemExit("\n" + "\n".join(res.stderr.strip().splitlines()[-4:]) + "\n\nThe download failed.")
        info = json.loads(res.stdout.strip().splitlines()[-1])
    index[source] = {"file": info["filepath"], "title": info["title"]}
    index_path.write_text(json.dumps(index, indent=1, ensure_ascii=False))
    return Path(info["filepath"]).parent, Path(info["filepath"]), info["title"], source


def seconds(text):
    """ "95", "1:35" or "0:01:35" -> seconds."""
    try:
        parts = [float(p) for p in str(text).split(":")]
    except ValueError:
        raise SystemExit(f"Not a time: {text} (write it as 95 or 1:35)")
    total = 0.0
    for p in parts:
        total = total * 60 + p
    return total


def cut(start, end):
    """ffmpeg options that keep only start..end (seconds; None = from the beginning / to the end)."""
    out = []
    if start:
        out += ["-ss", f"{start:.3f}"]
    if end:
        out += ["-to", f"{end:.3f}"]
    return out


def to_wav(media, wav, start=None, end=None):
    run(["ffmpeg", "-y", "-v", "error", "-i", media, *cut(start, end), "-vn", "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", wav])


def to_m4a(media, m4a, start=None, end=None):
    """The recording the app plays along. m4a seeks exactly, which the swipe-scrubbing needs."""
    encoders = subprocess.run(["ffmpeg", "-hide_banner", "-encoders"], capture_output=True, text=True).stdout
    codec = "aac_at" if " aac_at " in encoders else "aac"
    run(["ffmpeg", "-y", "-v", "error", "-i", media, *cut(start, end), "-vn", "-ac", "2", "-c:a", codec, "-b:a", "128k", "-movflags", "+faststart", m4a])


# ---- 2. Keep only the piano ---------------------------------------------------------------
# A solo piano comes out of the separation as 0% other instruments; a quiet jazz trio as 10%.
BAND_SHARE = 0.03  # more than this share of drums, bass and singing = not a solo piano


def demucs():
    from demucs_infer.pretrained import get_model

    model = get_model("htdemucs")  # the 4-part model; the 6-part one loses soft piano notes
    model.eval()
    return model


def separate(model, wav, progress):
    """Splits the sound into drums, bass, vocals and "other" (where the piano is).
    On the processor: this model fails on the Mac's graphics chip, and the processor takes ~35 s for 3 minutes."""
    import torch
    from demucs_infer.apply import apply_model

    tensor = torch.from_numpy(wav).float().unsqueeze(0)
    with torch.no_grad():
        stems = apply_model(model, tensor, device="cpu", split=True, progress=progress)[0]
    return {name: stems[i].numpy() for i, name in enumerate(model.sources)}


def band_share(model, wav, sr):
    """Listens to three 10-second samples: how much of the sound is drums, bass or singing?"""
    import numpy as np

    n, win = wav.shape[1], 10 * sr
    sample = wav if n <= 4 * win else np.concatenate([wav[:, int(n * f) : int(n * f) + win] for f in (0.25, 0.5, 0.75)], axis=1)
    stems = separate(model, sample, progress=False)
    energy = {name: float((s.astype("float64") ** 2).sum()) for name, s in stems.items()}
    total = sum(energy.values()) or 1.0
    return 1 - energy["other"] / total


def piano_only(wav_path, stem_path, mode):
    """Returns the file to transcribe: the recording itself, or its piano part."""
    if mode == "no":
        return wav_path, "solo piano (you said so)"
    import librosa
    import numpy as np
    import soundfile as sf

    try:
        model = demucs()
    except Exception as err:  # not installed, or its model can't be downloaded
        if mode == "yes":
            raise SystemExit(f"Can't separate the piano: {err}")
        return wav_path, "treated as solo piano (the separation tool isn't available)"

    wav, _ = librosa.load(wav_path, sr=model.samplerate, mono=False)
    wav = np.stack([wav, wav]) if wav.ndim == 1 else wav[:2]

    if mode == "auto":
        with Step("listen for other instruments"):
            share = band_share(model, wav, model.samplerate)
        if share <= BAND_SHARE:
            return wav_path, f"solo piano ({share:.0%} other instruments)"
        why = f"other instruments or singing ({share:.0%} of the sound), so the piano is separated first"
    else:
        why = "the piano is separated first (you said so)"

    say("  separate the piano ...")
    piano = separate(model, wav, progress=True)["other"].T
    peak = float(np.max(np.abs(piano)))
    if peak > 0:
        piano = piano / peak * 0.95
    sf.write(stem_path, piano, model.samplerate)
    return stem_path, why


# ---- 3. Sound to notes --------------------------------------------------------------------
class SegmentProgress:
    """The transcriber prints "Segment 3 / 31" lines; show them as one line of percent."""

    def __init__(self, out):
        self.out = out

    def write(self, text):
        m = re.search(r"Segment (\d+) / (\d+)", text)
        if m and int(m[2]):
            self.out.write(f"\r  transcribe ... {int(m[1]) * 100 // int(m[2])}%")
            self.out.flush()

    def flush(self):
        pass


def transcribe(audio_path, midi_path):
    import librosa
    import torch
    from piano_transcription_inference import PianoTranscription

    torch.load = functools.partial(torch.load, weights_only=False)  # the model file needs the old loading way
    t = time.time()
    audio, _ = librosa.load(audio_path, sr=16000, mono=True)
    with contextlib.redirect_stdout(SegmentProgress(sys.stdout)):
        res = PianoTranscription(device="cpu", checkpoint_path=None).transcribe(audio, str(midi_path))
    say(f"\r  transcribe ... {time.time() - t:.1f}s")

    return sorted(
        (
            {
                "midi": int(e["midi_note"]),
                "note": note_name(int(e["midi_note"])),
                "startMs": round(e["onset_time"] * 1000),
                "endMs": round(e["offset_time"] * 1000),
                "vel": int(e["velocity"]),
            }
            for e in res["est_note_events"]
        ),
        key=lambda n: (n["startMs"], n["midi"]),
    )


# ---- 5. Put the song in the app -----------------------------------------------------------
SONG_HEADER = """\
// One song for Piano Guide. Its name in the dropdown is set in songs/list.js.
// Made by ./add-song; running it again for the same song replaces this file.
//   audio - the recording that plays along, a file in this folder (optional)
// Each line is one note:
//   midi    - which key (60 = middle C, +1 per semitone)
//   note    - the key name, for reading only (optional)
//   startMs - when the note starts, in milliseconds from the beginning
//   endMs   - when the note ends, in milliseconds
//   vel     - how hard it is played, 1-127 (optional, default 80)
//   hand    - "R" or "L", which hand plays it (optional; guessed from the pitch if left out)
//   f       - which finger, 1-5 (optional; worked out automatically if left out)
// phrases: the short parts training mode loops, one after another (startMs to endMs)
"""


def js(value):
    return json.dumps(value, ensure_ascii=False)


def write_song(path, notes, audio, source, phrases=None, info=None):
    head = SONG_HEADER
    if info:
        head += f"// Found: {info['bpm']} bpm, {info['meter']} beats a bar, {info['bars']} bars.\n"
        if info.get("quality"):
            marks = " ".join(f"{i + 1}:{q:.2f}" for i, q in enumerate(info["quality"]))
            head += f"// How well each bar's notes match the sound (1 = exactly; below {CHECK_BELOW} = check by ear): {marks}\n"
    lines = [head + "addSong({"]
    if phrases:
        lines.append("  phrases: [")
        lines.append(",\n".join("    " + json.dumps({"startMs": p["startMs"], "endMs": p["endMs"]}) for p in phrases))
        lines.append("  ],")
    if source:
        lines.append(f"  source: {js(source)},")
    if audio:
        lines.append(f"  audio: {js(audio)},")
    lines.append("  notes: [")
    lines.append(",\n".join("    " + json.dumps(n, separators=(",", ":")) for n in notes))
    lines.append("  ]\n});\n")
    path.write_text("\n".join(lines))


def add_to_list(title, file):
    """Adds the song to songs/list.js, or renames it there if it is already listed."""
    path = SONGS / "list.js"
    text = path.read_text() if path.exists() else "// The songs in the dropdown, in this order.\nconst SONG_LIST = [\n];\n"
    entry = f"  {{ title: {js(title)}, file: {js(file)}, added: {int(time.time())} }},\n"
    old = re.search(r"^[ \t]*\{[^{}\n]*\bfile:\s*" + re.escape(js(file)) + r"[^{}\n]*\},?[ \t]*\n", text, flags=re.M)
    if old:
        text = text[: old.start()] + entry + text[old.end() :]
    else:
        end = text.rfind("]")
        if end < 0:
            raise SystemExit("songs/list.js has no closing ] - add the song there by hand.")
        head = text[:end]
        text = head + ("" if head.endswith("\n") else "\n") + entry + text[end:]
    path.write_text(text)


# ---- The whole trip -----------------------------------------------------------------------
def add_song(source, args):
    say(f"\n{source}")
    work, media, found_title, link = fetch(source, args.redo, args.browser)
    title = args.title or tidy_title(found_title)
    slug = slugify(title) or "song"

    start = seconds(args.start) if args.start else None
    end = seconds(args.end) if args.end else None
    if start and end and end <= start:
        raise SystemExit("--end must come after --start")
    span = f"-{start or 0:g}-{end or 'end'}" if (start or end) else ""
    wav = work / f"audio{span}.wav"
    if args.redo or not wav.exists():
        with Step("read the sound"):
            to_wav(media, wav, start, end)

    # The slow part is done once per recording, per time range and per way of hearing it (--band)
    raw_path = work / f"raw-{args.band}{span}.json"
    raw = None if args.redo else load_json(raw_path, None)
    if raw:
        say("  transcribe ... already done")
    else:
        heard, why = piano_only(wav, work / f"piano_stem{span}.wav", args.band)
        say(f"  -> {why}")
        raw = transcribe(heard, work / "output.mid")
        raw_path.write_text(json.dumps(raw, separators=(",", ":")))
    if not raw:
        raise SystemExit("No piano notes were found in this recording.")

    phrases, info = None, None
    if args.level == "lesson":
        from lesson import make_lesson

        steady = args.no_audio or args.steady
        with Step("find the beat, bars, hands and fingers"):
            notes, phrases, info = make_lesson(
                raw, None if steady else wav, bpm=args.bpm, meter=args.meter, steady=steady, bars_per_part=args.bars_per_part
            )
        say(f"  -> {info['bpm']} bpm, {info['bars']} bars, {len(phrases)} training parts")
        weak = [i + 1 for i, q in enumerate(info["quality"]) if q < CHECK_BELOW]
        if weak:
            say(f"  -> check by ear: bar{'s' if len(weak) > 1 else ''} {', '.join(map(str, weak))} (the notes match the sound less well there)")
    elif args.level == "full":
        notes = drop_ghosts(raw)
    else:
        notes = simplify(raw, args.min_gap)

    SONGS.mkdir(exist_ok=True)
    audio = None
    if not (args.no_audio or args.steady):
        audio = f"{slug}.m4a"
        if args.redo or span or not (SONGS / audio).exists():
            with Step("save the recording"):
                to_m4a(media, SONGS / audio, start, end)
    write_song(SONGS / f"{slug}.js", notes, audio, link, phrases, info)
    add_to_list(title, f"{slug}.js")

    secs = max(n["endMs"] for n in notes) // 1000
    say(f'  done: "{title}" - {len(notes)} notes ({len(raw)} heard), {secs // 60}:{secs % 60:02d} -> songs/{slug}.js')
    return slug


def main():
    p = argparse.ArgumentParser(prog="add-song", description="Add a song to Piano Guide from a YouTube link or a video/audio file.")
    p.add_argument("sources", nargs="+", metavar="link-or-file", help="a YouTube (or other site) link, or a video/audio file")
    p.add_argument("--title", help="the name in the dropdown (default: the video's or file's name)")
    p.add_argument("--band", choices=("auto", "yes", "no"), default="auto", help="other instruments or singing in the recording? (default: auto - it listens and decides)")
    p.add_argument("--start", metavar="TIME", help="start here (95 or 1:35); for a lesson, where the teacher starts playing the piece")
    p.add_argument("--end", metavar="TIME", help="stop here (95 or 1:35)")
    p.add_argument(
        "--level",
        choices=("lesson", "easy", "full"),
        default="lesson",
        help="lesson = every note on the beat, with hands, fingers and training parts (default); easy = one note per hand; full = every note as heard",
    )
    p.add_argument("--bpm", type=float, help="lesson: the tempo, if the one found is wrong (e.g. twice too fast)")
    p.add_argument("--meter", type=int, default=4, help="lesson: beats in a bar (default 4)")
    p.add_argument("--bars-per-part", type=int, default=2, metavar="N", help="lesson: bars in each training part (default 2)")
    p.add_argument("--steady", action="store_true", help="lesson: write the song at one even tempo, without the recording")
    p.add_argument("--min-gap", type=int, default=160, metavar="MS", help="easy level: the shortest time between two notes of one hand (default 160)")
    p.add_argument("--no-audio", action="store_true", help="don't save the recording; the app plays its own piano sound")
    p.add_argument("--no-open", action="store_true", help="don't open the app when done")
    p.add_argument("--browser", metavar="NAME", help="if YouTube refuses the download: use this browser's YouTube sign-in (chrome, safari, firefox, edge)")
    p.add_argument("--redo", action="store_true", help="download and transcribe again instead of reusing earlier work")
    args = p.parse_args()
    if args.title and len(args.sources) > 1:
        p.error("--title works with one song at a time")

    for tool in ("ffmpeg",):
        if not shutil.which(tool):
            raise SystemExit(f"{tool} is missing. Install it with: brew install {tool}")

    for source in args.sources:
        add_song(source, args)
    if not args.no_open and sys.platform == "darwin":
        subprocess.run(["open", str(APP / "index.html")])


if __name__ == "__main__":
    main()
