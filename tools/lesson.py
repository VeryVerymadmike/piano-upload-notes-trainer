"""Turns the notes heard in a piano lesson into a song for the training mode.

Used by add_song.py (--level lesson, the default). Every step works on the notes the transcriber
heard, so the teacher's talking between the playing doesn't confuse it:

  1. clean   - drops what nobody played (a held key heard twice, noise, blips)
  2. beats   - finds the beat and the bars, also when the teacher slows down or speeds up
  3. snap    - moves each note onto the nearest 16th (or triplet) of its beat
  4. hands   - which hand plays each note, following both hands as they move (no fixed split)
  5. fingers - the same fingering the app works out, written into the file
  6. parts   - 2 bars per training part (an odd bar at the end joins the last part)
  7. check   - compares the sound of each bar with its notes, so weak bars can be checked by ear

Real octaves and every note of a chord are kept.
"""

import math

import numpy as np

from add_song import drop_ghosts, note_name

HOP_MS = 10  # the time step for finding the beat
CHORD_MS = 40  # notes starting this close together are played together
HAND_SPAN = 12  # one hand covers an octave at most
MAX_FINGERS = 5
SPAN_COST = 0.5
POLY_COST = 1.2
FOLLOW = 0.4  # how fast a hand's place follows its latest notes


# ---- 1. Clean ----------------------------------------------------------------------------
SPLIT_GAP_MS = 20  # a key "pressed again" this soon after it ended, and quieter, is the same held note
SPLIT_VEL = 0.85
OVERTONES = (12, 19, 24, 28, 31, 36)  # a quiet note this far above a loud one is its overtone
OVERTONE_VEL = 0.6
STRAY_VEL = 0.7  # of the piece's typical loudness
STRAY_MS = 400
RING_MS = 300  # a note heard again this soon after it ended, much quieter, is still ringing
RING_VEL = 0.75


def clean(raw):
    """drop_ghosts() and then two mistakes transcribers make on a lesson recording: a held note cut
    in two where another note starts, and a quiet copy of a loud note an octave (or another overtone)
    away. A real repeated key always has a short silence before it."""
    notes = [dict(n) for n in drop_ghosts(raw)]
    notes.sort(key=lambda n: (n["startMs"], n["midi"]))
    last = {}
    joined = []
    for n in notes:
        p = last.get(n["midi"])
        if p and 0 <= n["startMs"] - p["endMs"] <= SPLIT_GAP_MS and n["vel"] < SPLIT_VEL * p["vel"]:
            p["endMs"] = max(p["endMs"], n["endMs"])
            continue
        last[n["midi"]] = n
        joined.append(n)
    out = []
    for n in joined:
        near = [m for m in joined if m is not n and abs(m["startMs"] - n["startMs"]) <= CHORD_MS]
        if any(
            n["vel"] < OVERTONE_VEL * m["vel"] and (n["midi"] - m["midi"] in OVERTONES or m["midi"] - n["midi"] == 12)
            for m in near
        ):
            continue
        out.append(n)
    # a quiet note while the same note (or its octave) still rings louder: the string heard again
    ringing = []
    for n in out:
        if any(
            m is not n and m["startMs"] + CHORD_MS < n["startMs"] <= m["endMs"] + RING_MS
            and (n["midi"] - m["midi"]) % 12 == 0 and n["vel"] < RING_VEL * m["vel"]
            for m in out
        ):
            continue
        ringing.append(n)
    out = ringing
    # a quiet note far from everything played around it: a rumble or a high overtone
    if not out:
        return out
    typical = float(np.median([n["vel"] for n in out]))
    keep = []
    for n in out:
        if n["vel"] < STRAY_VEL * typical:
            around = [m["midi"] for m in out if m is not n and abs(m["startMs"] - n["startMs"]) <= STRAY_MS]
            if not around or min(abs(n["midi"] - p) for p in around) > HAND_SPAN:
                continue
        keep.append(n)
    return keep


# ---- 2. Beats and bars --------------------------------------------------------------------
def note_onsets(notes, length_ms):
    """A curve that rises where notes start, louder for louder and lower notes (the bass marks the beat)."""
    env = np.zeros(length_ms // HOP_MS + 2)
    for n in notes:
        env[n["startMs"] // HOP_MS] += n.get("vel", 80) / 127 * (1.5 if n["midi"] < 60 else 1.0)
    k = np.exp(-0.5 * (np.arange(-4, 5) / 1.5) ** 2)
    return np.convolve(env, k / k.sum(), mode="same")


def find_beats(notes, bpm=None):
    """Beat times in ms. With bpm the tempo is held near it; otherwise it is found (half or double
    tempo is chosen so a beat lands between 60 and 140 bpm, where a teacher counts)."""
    import librosa

    end = max(n["endMs"] for n in notes) + 1000
    env = note_onsets(notes, end)
    sr = 1000 // HOP_MS * 512  # librosa counts in samples; one frame = HOP_MS
    kw = dict(onset_envelope=env, sr=sr, hop_length=512, units="time", trim=False)
    if bpm:
        tempo, beats = librosa.beat.beat_track(start_bpm=bpm, tightness=800, **kw)
    else:
        tempo, beats = librosa.beat.beat_track(start_bpm=96, tightness=400, **kw)
        tempo = float(np.atleast_1d(tempo)[0])
        if tempo > 140 or tempo < 60:
            want = tempo / 2 if tempo > 140 else tempo * 2
            tempo, beats = librosa.beat.beat_track(start_bpm=want, tightness=800, **kw)
    beats = [round(t * 1000) for t in np.atleast_1d(beats)]
    if len(beats) < 2:
        raise SystemExit("Couldn't find a beat in this recording.")
    # carry the beat back before the first note and on after the last one
    step = float(np.median(np.diff(beats)))
    first = min(n["startMs"] for n in notes)
    while beats[0] - step * 0.5 > first - step:
        beats.insert(0, round(beats[0] - step))
    last = max(n["endMs"] for n in notes)
    while beats[-1] < last + step:
        beats.append(round(beats[-1] + step))
    return beats


def beat_pos(beats, t):
    """The beat number of time t (fractional), and back."""
    i = int(np.clip(np.searchsorted(beats, t) - 1, 0, len(beats) - 2))
    return i + (t - beats[i]) / (beats[i + 1] - beats[i])


def beat_time(beats, pos):
    i = int(np.clip(math.floor(pos), 0, len(beats) - 2))
    return beats[i] + (pos - i) * (beats[i + 1] - beats[i])


def find_downbeat(notes, beats, meter):
    """Which beat starts the bars: the one where the bass and the harmony change most, with a
    head start for the beat the playing begins on (lessons usually start on beat 1)."""
    first = min(n["startMs"] for n in notes)
    first_beat = round(beat_pos(beats, first))
    score = np.zeros(meter)
    per_beat = {}
    for n in notes:
        b = beat_pos(beats, n["startMs"])
        if abs(b - round(b)) < 0.15:
            per_beat.setdefault(round(b), []).append(n)
    prev_bass = None
    for b in sorted(per_beat):
        group = per_beat[b]
        bass = min(n["midi"] for n in group)
        weight = len(group) * 0.5 + sum(n["endMs"] - n["startMs"] for n in group) / 1000
        if bass != prev_bass:
            weight += 1
        score[b % meter] += weight
        prev_bass = bass
    score[first_beat % meter] *= 1.25
    return int(np.argmax(score))


# ---- 3. Snap to the beat ------------------------------------------------------------------
GRIDS = ((2, 0.0), (4, 0.03), (3, 0.06))  # eighths first; 16ths and triplets need to fit clearly better


def snap_pos(pos):
    best = None
    for div, cost in GRIDS:
        q = round(pos * div) / div
        err = abs(pos - q) + cost
        if best is None or err < best[0]:
            best = (err, q)
    return best[1]


def snap(notes, beats, steady_bpm=None, lead_ms=1000):
    """Puts every note on its beat. With steady_bpm the song is also written at one even tempo
    (for a song without the recording); otherwise the times follow the recording."""
    out = []
    for n in notes:
        s = snap_pos(beat_pos(beats, n["startMs"]))
        e = max(snap_pos(beat_pos(beats, n["endMs"])), s + 0.25)
        m = dict(n, startPos=s, endPos=e)
        out.append(m)
    if steady_bpm:
        ms = 60000 / steady_bpm
        zero = min(m["startPos"] for m in out)
        to_ms = lambda p: round(lead_ms + (p - zero) * ms)
    else:
        to_ms = lambda p: round(beat_time(beats, p))
    for m in out:
        m["startMs"], m["endMs"] = to_ms(m["startPos"]), to_ms(m["endPos"]) - 18
    # one key can't sound twice at once: a repeat ends the note before it
    out.sort(key=lambda m: (m["startPos"], m["midi"]))
    seen = {}
    keep = []
    for m in out:
        p = seen.get(m["midi"])
        if p is not None and p["startPos"] == m["startPos"]:
            p["endMs"] = max(p["endMs"], m["endMs"])
            continue
        if p is not None and p["endMs"] > m["startMs"] - 18:
            p["endMs"] = m["startMs"] - 18
        seen[m["midi"]] = m
        keep.append(m)
    return keep


# ---- 4. Hands -----------------------------------------------------------------------------
def chords(notes):
    out = []
    for n in sorted(notes, key=lambda n: (n["startMs"], n["midi"])):
        if out and n["startMs"] - out[-1][0]["startMs"] <= CHORD_MS:
            out[-1].append(n)
        else:
            out.append([n])
    return out


def two_centres(notes):
    """Where the two hands mostly play: the two groups of pitches (1-D k-means)."""
    p = np.array(sorted(n["midi"] for n in notes), dtype=float)
    lo, hi = np.percentile(p, 20), np.percentile(p, 80)
    if hi - lo < 5:
        lo, hi = lo - 6, hi + 6
    for _ in range(20):
        cut = (lo + hi) / 2
        a, b = p[p < cut], p[p >= cut]
        if not len(a) or not len(b):
            break
        lo, hi = a.mean(), b.mean()
    return lo, hi


def split_cost(low, high, centre):
    """How unlikely it is that the left hand plays `low` and the right hand `high` (pitches, sorted)."""
    cost = 0.0
    for part, c in ((low, centre["L"]), (high, centre["R"])):
        if not part:
            continue
        if len(part) > MAX_FINGERS:
            return math.inf
        span = part[-1] - part[0]
        cost += SPAN_COST * span + POLY_COST * (len(part) - 1)  # a hand prefers a small, light grip
        if span > HAND_SPAN:
            cost += 4 * (span - HAND_SPAN)
        cost += sum(max(0.0, abs(p - c) - 4) for p in part)
    if low and high and high[0] - low[-1] < 1:
        cost += 3  # both hands on one key
    return cost


def assign_hands(notes):
    """Follows both hands through the piece. For each chord it tries every split between a lower
    left-hand part and a higher right-hand part, and takes the one closest to where each hand is."""
    lo, hi = two_centres(notes)
    centre = {"L": lo, "R": hi}
    held = {"L": [], "R": []}  # notes still sounding, by hand
    for chord in chords(notes):
        t = chord[0]["startMs"]
        for h in held:
            held[h] = [n for n in held[h] if n["endMs"] > t + 30]
        chord.sort(key=lambda n: n["midi"])
        pitches = [n["midi"] for n in chord]
        best = None
        for k in range(len(chord) + 1):
            low = sorted(pitches[:k] + [n["midi"] for n in held["L"]])
            high = sorted(pitches[k:] + [n["midi"] for n in held["R"]])
            c = split_cost(low, high, centre)
            # a lone note that fits both hands goes to the one it is closer to
            c += 0.01 * (sum(abs(p - centre["L"]) for p in pitches[:k]) + sum(abs(p - centre["R"]) for p in pitches[k:]))
            if best is None or c < best[0]:
                best = (c, k)
        k = best[1]
        for i, n in enumerate(chord):
            n["hand"] = "L" if i < k else "R"
        for h, part in (("L", chord[:k]), ("R", chord[k:])):
            if part:
                held[h] += part
                m = sum(n["midi"] for n in part) / len(part)
                centre[h] = (1 - FOLLOW) * centre[h] + FOLLOW * m
        if centre["R"] - centre["L"] < 5:  # keep the hands apart
            mid = (centre["R"] + centre["L"]) / 2
            centre["L"], centre["R"] = mid - 2.5, mid + 2.5
    return notes


# ---- 5. Fingers (the same rules as fingerChord() in script.js) ----------------------------
WHITE_OFF = (0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6)
IS_BLACK = (0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0)


def white_idx(m):
    return (m // 12) * 7 + WHITE_OFF[m % 12]


def finger_chord(part, d, anchor):
    if not part:
        return anchor
    ws = [white_idx(n["midi"]) for n in part]
    span = abs(ws[-1] - ws[0])
    fits = all(0 <= d * (w - anchor) <= 4 for w in ws)
    if span > 4 or (len(part) > 1 and not fits):
        anchor = ws[0]
    prev = 0
    for k, n in enumerate(part):
        w = ws[k]
        if span > 4:
            f = 1 + round(4 * abs(w - ws[0]) / span)
        else:
            if d * (w - anchor) < 0:
                anchor = w
            elif d * (w - anchor) > 4:
                anchor = w - d * 4
            f = 1 + d * (w - anchor)
        f = min(5 - (len(part) - 1 - k), max(prev + 1, f))
        if len(part) == 1 and IS_BLACK[n["midi"] % 12] and f in (1, 5):
            anchor += -d if f == 1 else d
            f = 2 if f == 1 else 4
        n["f"] = f
        prev = f
    return anchor


POSITION_SPAN = 7  # white keys one hand position may cover (thumb to little finger, stretched)


def assign_fingers(notes, window_beats=4):
    """Looks ahead: the notes a hand plays next are grouped into one hand position (at most 5 keys,
    at most POSITION_SPAN white keys apart, within one bar's length), and each key of the position gets its own finger, thumb
    on the lowest key for the right hand and on the highest for the left. A run like F G A C D
    becomes 1 2 3 4 5; a broken chord F C E C in the left hand 5 2 1 2."""
    for h in ("R", "L"):
        groups = [[n for n in c if n["hand"] == h] for c in chords(notes)]
        groups = [g for g in groups if g]
        i = 0
        while i < len(groups):
            keys = set()
            j = i
            while j < len(groups):
                more = keys | {n["midi"] for n in groups[j]}
                ws = [white_idx(m) for m in more]
                late = groups[j][0]["startPos"] - groups[i][0]["startPos"] >= window_beats
                if keys and (late or len(more) > MAX_FINGERS or max(ws) - min(ws) > POSITION_SPAN):
                    break
                keys = more
                j += 1
            finger_position(sorted(keys), h, groups[i:j])
            i = j
    return notes


def finger_position(keys, hand, groups):
    if hand == "L":
        keys = keys[::-1]  # thumb side first
    ws = [white_idx(m) for m in keys]
    span = abs(ws[-1] - ws[0])
    f = {}
    for k, m in enumerate(keys):
        off = abs(ws[k] - ws[0])
        want = 1 + (off if span <= 4 else round(4 * off / span))
        # each key its own finger, in order, leaving room for the keys after it
        f[m] = min(5 - (len(keys) - 1 - k), max(f[keys[k - 1]] + 1 if k else 1, want))
    if len(keys) == 1 and IS_BLACK[keys[0] % 12]:
        f[keys[0]] = 2  # a lone black key: not the short thumb
    for g in groups:
        for n in g:
            n["f"] = f[n["midi"]]


# ---- 6. Parts -----------------------------------------------------------------------------
def bars_of(notes, beats, downbeat, meter):
    """Start times (ms) of the bars that hold notes, plus the end of the last one."""
    first = min(n["startPos"] for n in notes)
    last = max(n["startPos"] for n in notes) + 0.01  # a held last chord doesn't add a bar
    b0 = downbeat + meter * math.floor((first - downbeat) / meter + 1e-6)
    starts = []
    b = b0
    while b < last - 0.01:
        starts.append(b)
        b += meter
    return starts, b


def parts(notes, bar_starts, bar_end, pos_to_ms, per_part=2):
    if not bar_starts:
        return []
    groups = [bar_starts[i : i + per_part] for i in range(0, len(bar_starts), per_part)]
    if len(groups) > 1 and len(groups[-1]) < per_part:
        tail = groups.pop()
        groups[-1] = groups[-1] + tail
    out = []
    for i, g in enumerate(groups):
        start = pos_to_ms(g[0]) if i else min(n["startMs"] for n in notes)
        end = pos_to_ms(groups[i + 1][0]) if i + 1 < len(groups) else max(n["endMs"] for n in notes)
        out.append({"startMs": round(start), "endMs": round(end), "bars": f"{bar_starts.index(g[0]) + 1}-{bar_starts.index(g[-1]) + 1}"})
    return out


# ---- 7. Check each bar against the sound --------------------------------------------------
def bar_quality(audio_path, notes, bar_ms):
    """Cosine match (0-1) between the pitch classes heard in each bar and the notes written for it."""
    import librosa

    y, sr = librosa.load(audio_path, sr=22050, mono=True)
    hop = 512
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hop)
    fps = sr / hop
    out = []
    for a, b in bar_ms:
        fa, fb = int(a / 1000 * fps), max(int(a / 1000 * fps) + 1, int(b / 1000 * fps))
        heard = chroma[:, fa:fb].mean(axis=1) if fb <= chroma.shape[1] else np.zeros(12)
        wrote = np.zeros(12)
        for n in notes:
            lo, hi = max(a, n["startMs"]), min(b, n["endMs"] + 18)
            if hi > lo:
                # a piano note fades: count its first second most
                age = (lo - n["startMs"]) / 1000
                wrote[n["midi"] % 12] += (hi - lo) / 1000 * math.exp(-age)
        den = np.linalg.norm(heard) * np.linalg.norm(wrote)
        out.append(float(heard @ wrote / den) if den else 0.0)
    return out


# ---- The whole lesson ---------------------------------------------------------------------
def make_lesson(raw, audio_path=None, bpm=None, meter=4, steady=False, bars_per_part=2):
    """Returns (notes, phrases, info) for the song file."""
    notes = clean(raw)
    if not notes:
        raise SystemExit("No piano notes were found.")
    beats = find_beats(notes, bpm)
    # the average tempo over the playing (the median is thrown off when the teacher slows down)
    first, last = min(n["startMs"] for n in notes), max(n["startMs"] for n in notes)
    inside = [b for b in beats if first - 100 <= b <= last + 100]
    real_bpm = 60000 * (len(inside) - 1) / (inside[-1] - inside[0]) if len(inside) > 2 else 60000 / float(np.median(np.diff(beats)))
    downbeat = find_downbeat(notes, beats, meter)
    steady_bpm = round(bpm or real_bpm) if steady else None
    notes = snap(notes, beats, steady_bpm)
    assign_hands(notes)
    assign_fingers(notes, meter)

    if steady_bpm:
        ms = 60000 / steady_bpm
        zero = min(n["startPos"] for n in notes)
        pos_to_ms = lambda p: 1000 + (p - zero) * ms
    else:
        pos_to_ms = lambda p: beat_time(beats, p)
    bar_starts, bar_end = bars_of(notes, beats, downbeat, meter)
    phrases = parts(notes, bar_starts, bar_end, pos_to_ms, bars_per_part)

    quality = []
    if audio_path and not steady_bpm:
        edges = [pos_to_ms(b) for b in bar_starts] + [pos_to_ms(bar_end)]
        quality = bar_quality(audio_path, notes, list(zip(edges, edges[1:])))

    vel = {"L": 70, "R": 85}
    out = [
        {
            "midi": n["midi"],
            "note": note_name(n["midi"]),
            "startMs": n["startMs"],
            "endMs": max(n["endMs"], n["startMs"] + 60),
            "vel": int(n.get("vel") or vel[n["hand"]]),
            "hand": n["hand"],
            "f": n["f"],
        }
        for n in sorted(notes, key=lambda n: (n["startMs"], n["midi"]))
    ]
    info = {"bpm": round(steady_bpm or real_bpm), "meter": meter, "bars": len(bar_starts), "quality": quality}
    return out, phrases, info
