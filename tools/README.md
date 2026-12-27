# Adding songs: setup on a new Mac

`./add-song` turns a YouTube link or a video/audio file into a song in the app.
It needs a set of Python tools that are too large to keep in this repo (about 1.2 GB),
so they are installed once per computer. Everything else is here.

## Install (once)

```
brew install ffmpeg node python@3.14
python3.14 -m venv ~/piano-guide/.venv
~/piano-guide/.venv/bin/pip install -r tools/requirements.txt
```

Then fetch the model that turns piano sound into notes (172 MB). The tool tries to download it
by itself with `wget`, which a Mac does not have, so do it by hand:

```
mkdir -p ~/piano_transcription_inference_data
curl -L -o ~/piano_transcription_inference_data/"note_F1=0.9677_pedal_F1=0.9186.pth" \
  "https://zenodo.org/record/4034264/files/CRNN_note_F1%3D0.9677_pedal_F1%3D0.9186.pth?download=1"
```

The model that separates a piano from a band downloads by itself the first time it is needed.

## Use

```
./add-song ~/Movies/lesson.mov --title "My Song"
./add-song "https://www.youtube.com/watch?v=..."
./add-song ~/Movies/lesson.mov --start 1:35 --end 2:02 --title "Lesson 1"
./add-song --help
```

A song is made as a **lesson** by default: every note of the recording, put on the beat, with the hand
and finger for each note and 2-bar training parts.

- `--start` / `--end`: keep only the part of a lesson video where the teacher plays the piece through
  (the talking and the slow demonstrations around it are left out).
- `--bpm 98`: if the tempo found is wrong (twice too fast or slow). `--meter 3` for a waltz.
- `--bars-per-part 4`: longer training parts.
- `--no-audio` (or `--steady`): the song is written at one even tempo and the app plays its own piano,
  instead of following the teacher's recording.
- Use recordings you have the right to use, and don't publish songs made from someone else's.
- When it is done it names the bars whose notes match the sound less well: check those by ear.
  The match of every bar is also written at the top of the song file.
- `--level easy` gives the old one-note-per-hand version; `--level full` every note as heard, unchanged.
- `python3 tools/compare_songs.py songs/new.js songs/checked.js` compares a made song with a
  checked one: notes, hands, fingers and training parts.

- Downloads and half-finished work are kept in `~/piano-guide/work`. It is safe to delete;
  it only saves time when the same song is run again.
- To keep the tools somewhere other than `~/piano-guide`, set `PIANO_GUIDE_HOME` to that folder.

## To see the app

Open `index.html`, or serve the folder: `npx serve -l 8080`, then http://localhost:8080/.
Don't use `python3 -m http.server`: it can't jump around inside a recording, which the app needs.

## What is in this folder

- `add_song.py` - the whole trip: download, separate the piano, sound to notes, make the lesson, add to the app.
- `lesson.py` - notes to a lesson: beat and bars, notes on the beat, hands, fingers, training parts, the check of each bar.
- `compare_songs.py` - how close a made song is to a checked one.
- `requirements.txt` - the exact Python packages (Python 3.14, PyTorch on the processor).
