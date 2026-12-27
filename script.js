const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const IS_BLACK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const WHITE_OFF = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];

const FINGER_COLORS = {
  1: "#f43f5e", // Both Thumbs
  2: "#3b82f6", // Both Index: strong blue
  3: "#16a34a", // Both Middle: strong green
  4: "#f59e0b", // Both Ring: orange
  5: "#a855f7", // Both Pinky
};

// ---- Interface colours: change these to restyle the note lanes and the keyboard ----
const COLORS = {
  // Note area (where notes fall)
  laneWhite: "#e2e8f0", // lanes above white keys
  laneBlack: "#111827", // lanes above black keys
  laneLine: "rgba(15, 23, 42, 0.15)", // line between two neighbouring white lanes (E-F, B-C)
  laneLineC: "rgba(15, 23, 42, 0.35)", // the line at each C, marking octaves
  timeLine: "rgba(100, 116, 139, 0.3)", // horizontal lines every second
  // Shade over the lanes (not the notes), in the app's navy (#131823), top to bottom.
  // Each line: [position 0..1 from top, darkness 0..1].
  laneShade: [
    [0, 0.95],
    [0.7, 0.85],
    [1.0, 0.65],
  ],

  // Keyboard
  keyWhite: "#e2e8f0",
  keyWhiteSoon: "#d3dae4", // white key about to be played
  keyWhitePressed: "#a3aec0", // white key being played: darker
  keyBlack: "#111827",
  keyBlackSoon: "#1f2937", // black key about to be played
  keyBlackPressed: "#4b5563", // black key being played: brighter
};

const SPLIT_MIDI = 60;
// Top to bottom: falling notes, then the keyboard with the hands lying on it.
// The keyboard is a few key-widths tall, so keys and hands keep the same shape on any screen;
// never taller than a third of the screen.
// 2.8 is about as low as it goes: any lower and resting fingers would have to curl more than a finger can
const KEY_HEIGHT_IN_WIDTHS = 2.8;
function stageLayout() {
  let whiteCount = 0;
  for (let m = minMidi; m <= maxMidi; m++) if (!IS_BLACK[m % 12]) whiteCount++;
  const wKeyW = viewW / Math.max(1, whiteCount);
  // A minimum height keeps the keys readable; the hands stretch a little to fit.
  const minH = viewW > viewH ? 70 : 60;
  const kbH = Math.round(Math.max(minH, Math.min(viewH * 0.34, wKeyW * KEY_HEIGHT_IN_WIDTHS)));
  return { kbH, rollH: Math.max(80, viewH - kbH) };
}
const SONG_STORAGE_KEY = "pianoGuide.song";

const $ = (id) => document.getElementById(id);
const canvas = $("guideCanvas");
const ctx = canvas.getContext("2d", { alpha: false });
const stage = $("stage");
const songSelect = $("songSelect");
const volumeRange = $("volumeRange");
const volumeVal = $("volumeVal");
const volumeWrap = $("volumeWrap");
const volumeRow = $("volumeRow");
const VOLUME_STORAGE_KEY = "pianoGuide.volume";
const progress = $("progress");
const progressFill = $("progressFill");
const progressLabel = $("progressLabel");
let progressSecond = ""; // the screen-reader text is updated once a second, not every frame
let progressTrackPx = -1;
let progressFillPx = -1;
let progressTopPx = 0; // the line starts this far down (below the mic in landscape)

let notes = [];
let maxDurMs = 1500;
let minMidi = 24;
let maxMidi = 89;
// The song's own keys (from its lowest to its highest note); in landscape the whole 88-key piano is shown instead
let songMinMidi = minMidi;
let songMaxMidi = maxMidi;
function applyKeyRange() {
  const landscape = viewW > viewH;
  minMidi = landscape ? 21 : songMinMidi; // A0
  maxMidi = landscape ? 108 : songMaxMidi; // C8
}
let totalMs = 83400;

let playing = false;
let soundOn = true; // false when the volume is at 0
let volumePct = 100; // the slider, 0-100
let volumeBeforeMute = 100;
let masterGain = null; // every note the app plays goes through this, so the slider sets their loudness
let speed = 1;
let aheadMs = 3000;
let currentMs = 0;
let lastFramePerf = 0;

let mediaEl = null;
let mediaUrl = null;
let mediaAnchorMs = 0;
let perfAnchor = 0;

let audioCtx = null;
const activeVoices = new Set();

let viewW = 0;
let viewH = 0;
let dpr = 1;

const whiteIdx = (m) => Math.floor(m / 12) * 7 + WHITE_OFF[m % 12];
const midiName = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);

// Fingers for one hand's notes that start together, listed thumb side first (dir 1 = right hand).
// `anchor` is the white key under the thumb; the new one is returned. A chord that the hand can't cover
// from where it is gets the thumb on its thumb-side note (a third B-D is 1-3, not 4-5). A chord wider than the hand's
// five keys is spread over the fingers by position (an octave D-F#-D gets 5-4-1, not 5-5-1).
// No finger is used twice, and each note leaves enough fingers for the notes after it.
function fingerChord(list, dir, anchor) {
  if (!list.length) return anchor;
  const ws = list.map((n) => whiteIdx(n.midi));
  const span = Math.abs(ws[ws.length - 1] - ws[0]);
  const fits = ws.every((w) => dir * (w - anchor) >= 0 && dir * (w - anchor) <= 4);
  if (span > 4 || (list.length > 1 && !fits)) anchor = ws[0];
  let prevF = 0;
  for (let k = 0; k < list.length; k++) {
    const n = list[k];
    if (n.f) { prevF = n.f; continue; }
    const w = ws[k];
    let f;
    if (span > 4) {
      f = 1 + Math.round((4 * Math.abs(w - ws[0])) / span);
    } else {
      if (dir * (w - anchor) < 0) anchor = w;
      else if (dir * (w - anchor) > 4) anchor = w - dir * 4;
      f = 1 + dir * (w - anchor);
    }
    n.f = Math.min(5 - (list.length - 1 - k), Math.max(prevF + 1, f));
    // A lone black key goes to finger 2 or 4 rather than the short thumb or pinky: shift the hand one key
    if (list.length === 1 && IS_BLACK[n.midi % 12] && (n.f === 1 || n.f === 5)) {
      anchor += n.f === 1 ? -dir : dir;
      n.f = n.f === 1 ? 2 : 4;
    }
    prevF = n.f;
  }
  return anchor;
}

// Mirrored 5-finger assignment (RH: thumb low -> pinky high; LH: thumb high -> pinky low)
// No duplicate finger within one hand's chord, so two identical colors together = both hands.
function assignFingers(list) {
  let rhAnchor = whiteIdx(55);
  let lhAnchor = whiteIdx(48);

  for (let i = 0; i < list.length; ) {
    let j = i + 1;
    while (j < list.length && list[j].startMs - list[i].startMs <= 40) j++;

    const chord = list.slice(i, j).sort((a, b) => a.midi - b.midi);
    let split = SPLIT_MIDI;
    if (chord.length > 1 && chord[chord.length - 1].midi - chord[0].midi > 12) {
      let maxGap = 0;
      for (let k = 1; k < chord.length; k++) {
        const gap = chord[k].midi - chord[k - 1].midi;
        if (gap > maxGap) {
          maxGap = gap;
          split = (chord[k].midi + chord[k - 1].midi) * 0.5;
        }
      }
    }

    const rh = [];
    const lh = [];
    for (let k = 0; k < chord.length; k++) {
      const hand = chord[k].hand || (chord[k].midi >= split ? "R" : "L"); // the song's own hand, else by pitch
      chord[k].hand = hand;
      (hand === "R" ? rh : lh).push(chord[k]);
    }

    lh.reverse(); // highest -> lowest for mirrored LH thumb-to-pinky
    rhAnchor = fingerChord(rh, 1, rhAnchor);
    lhAnchor = fingerChord(lh, -1, lhAnchor);

    i = j;
  }
}

function loadNotes(raw) {
  notes = raw
    .map((n) => ({
      midi: Number(n.midi),
      note: n.note || midiName(Number(n.midi)),
      startMs: Number(n.startMs),
      endMs: Math.max(Number(n.endMs), Number(n.startMs) + 60),
      vel: Number(n.vel ?? 80),
      f: n.f ? Number(n.f) : 0,
      hand: n.hand === "L" || n.hand === "R" ? n.hand : "",
    }))
    .sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);

  if (!notes.length) return;
  assignFingers(notes);

  let lo = 127;
  let hi = 0;
  let maxEnd = 0;
  maxDurMs = 500;

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.midi < lo) lo = n.midi;
    if (n.midi > hi) hi = n.midi;
    if (n.endMs > maxEnd) maxEnd = n.endMs;
    const dur = n.endMs - n.startMs;
    if (dur > maxDurMs) maxDurMs = dur;
  }

  // Start and end the keyboard on white keys so the edges look like a real keyboard
  songMinMidi = Math.max(21, lo - 1);
  songMaxMidi = Math.min(108, hi + 1);
  while (IS_BLACK[songMinMidi % 12]) songMinMidi--;
  while (IS_BLACK[songMaxMidi % 12]) songMaxMidi++;
  applyKeyRange();
  updateDuration(maxEnd + 1500);
  placeHandsAtStart();
}

function updateDuration(minTotal) {
  const mediaDur = mediaEl && isFinite(mediaEl.duration) ? mediaEl.duration * 1000 : 0;
  totalMs = Math.max(minTotal, mediaDur, 2000);
}

function clearMedia() {
  if (mediaEl) {
    mediaEl.pause();
    mediaEl.src = "";
    mediaEl = null;
  }
  if (mediaUrl) {
    URL.revokeObjectURL(mediaUrl);
    mediaUrl = null;
  }
}

// A dropped audio/video file
function loadMediaFile(file) {
  const url = URL.createObjectURL(file);
  loadMedia(url, url);
}

// The recording that plays along with the notes: a dropped file, or a song's own (its "audio" line).
function loadMedia(src, objectUrl = null) {
  pause();
  clearMedia();

  const el = document.createElement("audio");
  mediaEl = el;
  mediaUrl = objectUrl;
  el.src = src;
  el.preload = "auto";
  el.preservesPitch = true;
  el.playbackRate = speed;
  el.muted = !soundOn;
  el.volume = volumeGain();
  el.addEventListener("loadedmetadata", () => {
    if (mediaEl !== el) return;
    const notesEnd = notes.length ? Math.max(...notes.map((n) => n.endMs)) + 1000 : 0;
    updateDuration(notesEnd);
    el.currentTime = currentMs / 1000;
  });
  el.addEventListener("ended", () => {
    if (mediaEl === el) playing = false;
  });
  // The recording is missing or can't be played: carry on with the app's own piano sound
  el.addEventListener("error", () => {
    if (mediaEl !== el) return;
    clearMedia();
    lastFramePerf = performance.now();
  });
}

function lowerBound(targetMs) {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].startMs < targetMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// The ear hears loudness roughly logarithmically; squaring makes the slider feel even.
const volumeGain = () => (volumePct / 100) ** 2;

function ensureAudioCtx() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = volumeGain();
    // Keeps loud chords from distorting
    const limiter = audioCtx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    masterGain.connect(limiter);
    limiter.connect(audioCtx.destination);
    decodePianoSamples();
  }
  // "suspended" before the first tap; iPhones also leave it "interrupted" after the app was in the background
  if (audioCtx.state !== "running") audioCtx.resume().catch(() => {});
}

// The piano sound: recordings of a real grand piano (Salamander Grand Piano by Alexander Holm, CC BY 3.0),
// one every three keys; a key in between plays the nearest recording a little higher or lower.
// They download with the page; until one is ready its keys use a simple made-up tone.
const PIANO_SAMPLES = Array.from({ length: 30 }, (_, i) => 21 + 3 * i); // A0 to C8
const pianoFiles = new Map(); // key -> the recording's file, loading
const pianoBuffers = new Map(); // key -> the recording, ready to play
function fetchPianoSamples() {
  for (const m of PIANO_SAMPLES) {
    pianoFiles.set(m, fetch(`piano/${m}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null));
  }
}
function decodePianoSamples() {
  for (const m of PIANO_SAMPLES) {
    pianoFiles.get(m)?.then((data) => {
      if (data) audioCtx.decodeAudioData(data, (buf) => pianoBuffers.set(m, buf), () => {});
    });
  }
}

function triggerSynthNote(n) {
  if (!soundOn || mediaEl) return;
  ensureAudioCtx();
  const sample = Math.max(21, Math.min(108, 21 + 3 * Math.round((n.midi - 21) / 3)));
  const buf = pianoBuffers.get(sample);
  if (buf) playPianoNote(n, buf, sample);
  else playToneNote(n);
}

function playPianoNote(n, buf, sample) {
  const now = audioCtx.currentTime;
  const rate = Math.pow(2, (n.midi - sample) / 12);
  const lasts = buf.duration / rate; // the recording's length at this pitch
  const release = now + Math.min(lasts, Math.max(0.08, (n.endMs - n.startMs) / 1000 / speed));

  const src = audioCtx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const gain = audioCtx.createGain();
  gain.gain.setValueAtTime(0.9 * Math.pow((n.vel || 80) / 127, 1.5), now);
  gain.gain.setTargetAtTime(0, release, 0.08); // the damper comes down when the key is let go
  src.connect(gain);
  gain.connect(masterGain);
  src.start(now);
  src.stop(Math.min(now + lasts, release + 0.6));

  const voice = { sources: [src], gain };
  activeVoices.add(voice);
  src.onended = () => activeVoices.delete(voice);
}

function playToneNote(n) {
  const now = audioCtx.currentTime;
  const durSec = Math.min(2.6, Math.max(0.08, (n.endMs - n.startMs) / 1000 / speed));
  const freq = 440 * Math.pow(2, (n.midi - 69) / 12);
  const gainPeak = Math.min(0.2, (n.vel / 127) * 0.16);

  const osc1 = audioCtx.createOscillator();
  const osc2 = audioCtx.createOscillator();
  const gain = audioCtx.createGain();

  osc1.type = "triangle";
  osc2.type = "sine";
  osc1.frequency.setValueAtTime(freq, now);
  osc2.frequency.setValueAtTime(freq * 2, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, gainPeak * 0.35), now + durSec * 0.5);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec + 0.12);

  osc1.connect(gain);
  osc2.connect(gain);
  gain.connect(masterGain);

  osc1.start(now);
  osc2.start(now);
  osc1.stop(now + durSec + 0.14);
  osc2.stop(now + durSec + 0.14);

  const voice = { sources: [osc1, osc2], gain };
  activeVoices.add(voice);
  osc1.onended = () => activeVoices.delete(voice);
}

function stopAllVoices() {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  for (const v of activeVoices) {
    try {
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0.0001, now, 0.015);
      for (const src of v.sources) src.stop(now + 0.05);
    } catch (_) {}
  }
  activeVoices.clear();
}

function syncMediaAnchor() {
  if (!mediaEl) return;
  mediaAnchorMs = mediaEl.currentTime * 1000;
  perfAnchor = performance.now();
}

function play() {
  if (currentMs >= totalMs - 20) currentMs = 0;
  if (training && (currentMs >= loopEnd() || currentMs < loopStart() - 1)) currentMs = loopStart();
  playing = true;
  lastFramePerf = performance.now();

  if (mediaEl) {
    mediaEl.currentTime = currentMs / 1000;
    mediaEl.playbackRate = speed;
    mediaEl.muted = !soundOn;
    mediaEl.play().then(syncMediaAnchor).catch(() => {});
    syncMediaAnchor();
  } else if (soundOn) {
    ensureAudioCtx();
  }
}

function pause() {
  playing = false;
  if (mediaEl) mediaEl.pause();
  stopAllVoices();
}

// From the beginning, and playing (the voice command "restart" or "start", and the R key).
function restart() {
  if (training) return restartRound(); // the start of the parts being practised
  seekTo(0);
  if (!playing) play();
}

function togglePlay() {
  playing ? pause() : play();
}

function seekTo(ms) {
  currentMs = Math.max(0, Math.min(totalMs, ms));
  if (training && (currentMs < loopStart() - 1 || currentMs >= loopEnd())) {
    phraseFrom = phraseTo = phraseAt(currentMs); // dragging the song elsewhere picks the part there
  }
  stopAllVoices();
  if (mediaEl) {
    mediaEl.currentTime = currentMs / 1000;
    syncMediaAnchor();
  }
  lastFramePerf = performance.now();
}

function setVolume(pct) {
  volumePct = Math.min(100, Math.max(0, Math.round(pct)));
  soundOn = volumePct > 0;
  volumeRange.value = volumePct;
  volumeWrap.style.setProperty("--p", volumePct / 100); // places the track fill and the number on the knob
  volumeRange.setAttribute("aria-valuetext", `${volumePct}%`);
  volumeVal.textContent = volumePct;
  volumeRow.classList.toggle("muted", !soundOn); // speaker icon shows "no sound" at 0
  if (masterGain) masterGain.gain.setTargetAtTime(volumeGain(), audioCtx.currentTime, 0.015);
  if (mediaEl) {
    mediaEl.volume = volumeGain();
    mediaEl.muted = !soundOn;
  }
  if (!soundOn) stopAllVoices();
  try { localStorage.setItem(VOLUME_STORAGE_KEY, String(volumePct)); } catch (_) {}
}

function formatTime(ms) {
  const s = Math.max(0, ms / 1000);
  const mins = Math.floor(s / 60);
  const secs = (s % 60).toFixed(1).padStart(4, "0");
  return `${mins}:${secs}`;
}

// The line on the right edge of the falling-notes area fills from the bottom up as the song plays.
// Sizes are whole pixels so its edges stay sharp.
function updateProgress() {
  const frac = totalMs > 0 ? Math.min(1, Math.max(0, currentMs / totalMs)) : 0;
  const trackPx = Math.round(stageLayout().rollH - progressTopPx);
  const fillPx = Math.round(frac * trackPx);
  if (trackPx !== progressTrackPx) {
    progressTrackPx = trackPx;
    progress.style.height = `${trackPx}px`;
  }
  if (fillPx !== progressFillPx) {
    progressFillPx = fillPx;
    progressFill.style.height = `${fillPx}px`;
  }
  const second = `${Math.floor(currentMs / 1000)}/${totalMs}`;
  if (second !== progressSecond) {
    progressSecond = second;
    progress.setAttribute("aria-valuenow", Math.round(frac * 100));
    progress.setAttribute("aria-valuetext", `${formatTime(currentMs)} of ${formatTime(totalMs)}`);
  }
}

// 1 is normal speed. Used by the voice commands.
function setPlaybackSpeed(value) {
  speed = value;
  if (mediaEl) {
    mediaEl.playbackRate = speed;
    syncMediaAnchor();
  }
}

function resizeCanvas() {
  const rect = stage.getBoundingClientRect();
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  viewW = Math.max(1, rect.width);
  viewH = Math.max(1, rect.height);
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  applyKeyRange(); // turning the phone switches between the song's keys and the full piano
  // The side controls in landscape stop at the top of the keyboard; the progress line starts below the mic
  document.documentElement.style.setProperty("--kb-h", `${stageLayout().kbH}px`);
  progressTopPx = parseFloat(getComputedStyle(progress).top) || 0;
}

function drawRoundedRect(x, y, w, h, r) {
  ctx.beginPath();
  addRoundedRect(x, y, w, h, r);
}

// Adds a rounded rectangle to the current path without starting a new one
function addRoundedRect(x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

const activeMidis = new Map();

// "Hands off" hides the hands and colours each pressed key by its finger instead; remembered between visits
const HANDS_STORAGE_KEY = "piano-guide-hands";
let handsShown = true;
try { handsShown = localStorage.getItem(HANDS_STORAGE_KEY) !== "off"; } catch (_) {}
function setHandsShown(on) {
  handsShown = on;
  try { localStorage.setItem(HANDS_STORAGE_KEY, on ? "on" : "off"); } catch (_) {}
}
const upcomingMidis = new Map();

function drawFrame(nowPerf) {
  let prevMs = currentMs;

  if (playing) {
    if (mediaEl && !mediaEl.paused) {
      const predicted = mediaAnchorMs + (nowPerf - perfAnchor) * speed;
      const actual = mediaEl.currentTime * 1000;
      const drift = actual - predicted;
      if (Math.abs(drift) > 35) {
        mediaAnchorMs = actual;
        perfAnchor = nowPerf;
        currentMs = actual;
      } else {
        mediaAnchorMs += drift * 0.08;
        currentMs = predicted;
      }
    } else if (!mediaEl) {
      const dt = Math.min(50, Math.max(0, nowPerf - lastFramePerf)); // a frame can be stamped just before play() started
      currentMs += dt * speed;
      if (training && currentMs >= loopEnd()) {
        // Round the parts again
        seekTo(loopStart());
        prevMs = currentMs - 1;
      }
      if (currentMs >= totalMs) {
        currentMs = totalMs;
        pause();
      }
    }
    lastFramePerf = nowPerf;

    if (!mediaEl && soundOn && currentMs > prevMs) {
      const startIdx = lowerBound(prevMs);
      for (let i = startIdx; i < notes.length; i++) {
        const n = notes[i];
        if (n.startMs > currentMs) break;
        if (n.startMs > prevMs && inPractice(n)) triggerSynthNote(n);
      }
    }
  }

  updateProgress();

  // Notes fall from the top; a note reaches the keyboard (the hit line) when it should be pressed.
  const { rollH, kbH } = stageLayout();
  const pxPerMs = rollH / aheadMs; // the roll shows the next `aheadMs` of music
  const layout = keyLayout(viewW);

  // The note area mirrors the keyboard: white lanes above white keys, dark lanes above black keys
  ctx.fillStyle = "#131926";
  ctx.fillRect(0, 0, viewW, viewH);
  ctx.fillStyle = COLORS.laneWhite;
  ctx.fillRect(0, 0, viewW, rollH);
  ctx.fillStyle = COLORS.laneBlack;
  for (const [, k] of layout.keys) {
    if (k.black) ctx.fillRect(k.x, 0, k.w, rollH);
  }
  // Thin lines between neighbouring white lanes (E-F, B-C), darker at each C so octaves are easy to find
  for (const m of layout.whites) {
    if (IS_BLACK[(m + 11) % 12]) continue;
    ctx.fillStyle = m % 12 === 0 ? COLORS.laneLineC : COLORS.laneLine;
    ctx.fillRect(Math.round(layout.keys.get(m).x), 0, 1, rollH);
  }

  // Time grid moving down with the notes (a grey that shows on both white and dark lanes)
  const stepMs = aheadMs <= 2000 ? 500 : 1000;
  const topTimeMs = currentMs + aheadMs;
  ctx.fillStyle = COLORS.timeLine;
  for (let t = Math.ceil(currentMs / stepMs) * stepMs; t <= topTimeMs; t += stepMs) {
    ctx.fillRect(0, Math.round(rollH - (t - currentMs) * pxPerMs), viewW, 1);
  }

  // Shade the lanes, darker at the top and bottom and lighter in the middle.
  // The notes are drawn after this, so they stay bright.
  const shade = ctx.createLinearGradient(0, 0, 0, rollH);
  for (const [at, dark] of COLORS.laneShade) {
    shade.addColorStop(at, `rgba(19, 24, 35, ${dark})`); // the app's navy
  }
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, viewW, rollH);

  activeMidis.clear();
  upcomingMidis.clear();
  for (const fr of Object.values(handFrame)) {
    fr.active.clear();
    fr.soon.clear();
    fr.held.length = 0;
    fr.next = null;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, viewW, rollH);
  ctx.clip(); // notes slide under the keyboard once played

  // Visible notes via O(log n) lookup; white-key notes first so black-key notes sit on top
  const scanStart = lowerBound(currentMs - maxDurMs);
  for (const blackPass of [false, true]) {
    for (let i = scanStart; i < notes.length; i++) {
      const n = notes[i];
      if (n.startMs > topTimeMs) break;
      if (n.endMs < currentMs) continue;
      const k = layout.keys.get(n.midi);
      if (!k || k.black !== blackPass || !inPractice(n)) continue;

      const color = FINGER_COLORS[n.f] || FINGER_COLORS[1];
      const isHit = n.startMs <= currentMs;

      const fr = handFrame[n.hand];
      if (fr) {
        if (isHit) fr.held.push(n);
        else if (!fr.next || n.startMs < fr.next.startMs) fr.next = n;
      }

      if (isHit) {
        activeMidis.set(n.midi, { color, f: n.f });
        fr?.active.set(n.f, n.midi);
      } else if (n.startMs - currentMs <= 450) {
        const prox = 1 - (n.startMs - currentMs) / 450;
        const prev = upcomingMidis.get(n.midi);
        if (!prev || prox > prev.prox) upcomingMidis.set(n.midi, { prox, color });
        const prevSoon = fr?.soon.get(n.f);
        if (fr && (!prevSoon || prox > prevSoon.prox)) fr.soon.set(n.f, { midi: n.midi, prox });
      }

      const yBottom = rollH - (n.startMs - currentMs) * pxPerMs;
      const h = Math.max(6, (n.endMs - n.startMs) * pxPerMs);
      const pad = k.black ? 1 : 2;
      const x = k.x + pad;
      const w = Math.max(3, k.w - pad * 2);

      ctx.save();
      // A note being played keeps its finger colour; its glow is white at the edge, fading out into the colour
      ctx.fillStyle = color;
      if (isHit) {
        ctx.shadowColor = color; // outer halo in the finger colour
        ctx.shadowBlur = 12;
      }
      drawRoundedRect(x, yBottom - h, w, h, 2);
      ctx.fill();
      if (isHit) {
        ctx.shadowColor = "rgba(255, 255, 255, 0.9)"; // tight white glow right at the edge
        ctx.shadowBlur = 4;
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
        ctx.stroke();
      }
      ctx.restore();

      // Finger number at the bottom of the note (the end that reaches the key first)
      const visibleBottom = Math.min(yBottom, rollH);
      const visibleH = visibleBottom - Math.max(0, yBottom - h);
      if (visibleH >= 14 && w >= 9) {
        ctx.fillStyle = "#0b0e14";
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.font = `800 ${Math.min(13, Math.max(9, w * 0.55))}px system-ui`;
        ctx.fillText(String(n.f), x + w * 0.5, visibleBottom - 3);
        if (visibleH >= 34 && w >= 22) {
          ctx.font = `600 ${Math.min(10, Math.max(8, w * 0.3))}px system-ui`;
          ctx.fillText(n.note, x + w * 0.5, visibleBottom - 18);
        }
      }
    }
  }
  ctx.restore();

  drawKeyboard(rollH, kbH, layout);

  // Clamped: frames can arrive out of order (e.g. after a tab switch); never step backwards or too far
  updateHands(Math.max(0, Math.min(100, nowPerf - (lastHandPerf || nowPerf))));
  lastHandPerf = Math.max(lastHandPerf, nowPerf);
  if (handsShown) drawHands(rollH + kbH, kbH, layout);

  requestAnimationFrame(drawFrame);
}

// Where each key sits across the screen; shared by the falling notes and the keyboard so they line up.
function keyLayout(width) {
  const whites = [];
  for (let m = minMidi; m <= maxMidi; m++) {
    if (!IS_BLACK[m % 12]) whites.push(m);
  }
  const wKeyW = width / Math.max(1, whites.length);
  const bKeyW = wKeyW * 0.62;
  const keys = new Map();
  whites.forEach((m, i) => keys.set(m, { x: i * wKeyW, w: wKeyW, black: false }));
  for (let m = minMidi; m <= maxMidi; m++) {
    if (!IS_BLACK[m % 12]) continue;
    const prevWhite = keys.get(m - 1);
    if (prevWhite) keys.set(m, { x: prevWhite.x + wKeyW - bKeyW * 0.5, w: bKeyW, black: true });
  }
  return { whites, keys, wKeyW };
}

// ---- Hand guide ----
// Two see-through hands lying on the keyboard, seen from above with the player at the bottom of the screen.
//
// Each hand is a small skeleton: a palm with fixed anchor points (the knuckle of each finger, the thumb's
// base joint and the wrist), and fingers reaching from those anchors to their keys. Each finger can only
// reach so far, so when a finger (usually the thumb) has to go further, the palm slides and turns to let it,
// the way a real hand rolls toward the pinky side when the thumb reaches up onto a black key.
//
// Hand maths uses "hand units": x in white-key widths from the keyboard's left edge, y upwards from the
// keyboard's bottom edge with the keyboard HAND_UNITS_TALL units tall. Keys and hands then keep their
// proportions on any screen.
const HAND_DIR = { R: 1, L: -1 }; // thumb -> pinky goes right for the right hand, left for the left hand
const HAND_UNITS_TALL = KEY_HEIGHT_IN_WIDTHS; // so hands keep their shape whatever the keyboard height

// Fingertip height, in keyboard heights above the keyboard's bottom edge.
// Black keys cover the top half, so 0-0.5 is the front of the white keys and 0.5-1 is the black keys.
// Like a pianist's hand, white keys are played on their front part, in front of the black keys (there is no
// room for a finger between two black keys), and only black keys take the fingers further in.
// Resting tips follow a real hand: middle finger longest, ring and index a little shorter,
// pinky clearly shorter, and the thumb tip low.
const REST_DEPTH = [0, 0.14, 0.29, 0.33, 0.3, 0.23];
const PRESS_LIFT = 0.03; // a pressing finger reaches a touch further than at rest
// Where the black keys start, in keyboard heights. Drawn a little shorter than on a real piano (about 0.37),
// so the white keys have room in front of them to show where they are played.
const BLACK_KEY_FRONT = 0.5;
// Black keys: the fingers reach in onto them. The thumb reaching onto one makes the hand turn a little
// towards the pinky.
const THUMB_BLACK_DEPTH = BLACK_KEY_FRONT + 0.05; // just onto the front of the black key, as a thumb does
const pressDepth = (f, black) => {
  if (!black) return REST_DEPTH[f] + PRESS_LIFT;
  if (f === 1) return THUMB_BLACK_DEPTH;
  return Math.max(REST_DEPTH[f] + PRESS_LIFT, BLACK_KEY_FRONT + 0.09);
};
const PALM_Y = -0.05; // the middle knuckle's height at rest, in keyboard heights: just below the keys' front edge
// In white-key widths, tapering a little to the pinky. The thumb's also sets its length (see reachOf).
// Fingers are drawn thinner than real ones so neighbours stay apart and the keys show between them.
const FINGER_WIDTH = [0, 0.64, 0.58, 0.6, 0.56, 0.5];
const THUMB_LENGTH_WIDTH = 0.74; // the thumb drawing's length is set as if it were this wide

// Palm anchors (the red dots on the skeleton reference), in hand units relative to the middle knuckle:
// x towards the pinky, y up. [1] is the thumb's base joint, [2]-[5] the knuckles of index to pinky.
const ANCHORS = [null, { x: -1.03, y: -1.77 }, { x: -0.8, y: -0.13 }, { x: 0, y: 0 }, { x: 0.7, y: -0.15 }, { x: 1.32, y: -0.6 }];
const WRIST = [{ x: 0.95, y: -2.35 }, { x: -0.05, y: -2.85 }]; // pinky side, then middle of the wrist
const PALM_PIVOT = { x: 0.15, y: -1.3 }; // the palm turns around its centre
const PALM_INERTIA = 2; // larger = the palm prefers sliding over turning
const PALM_MAX_TURN = 0.35; // radians, about 20 degrees
const PALM_MAX_SLIDE = { x: 1.6, up: 1.8, down: 0.5 }; // in hand units
// The thumb's base may slide this fraction of the way towards the index knuckle before the palm has to move
const THUMB_FLEX_MAX = 0.5;
// Resting fingertip positions relative to the middle knuckle: one key apart, heights from REST_DEPTH
const REST_LOCAL = [0, 1, 2, 3, 4, 5].map((f) => ({ x: f - 3, y: (REST_DEPTH[f] - PALM_Y) * HAND_UNITS_TALL }));
// Each finger's length at rest, knuckle to tip, and the shortest it may ever be drawn (as a share of that)
const REST_LENGTH = [0, 1, 2, 3, 4, 5].map((f) => f && Math.hypot(REST_LOCAL[f].x - ANCHORS[f].x, REST_LOCAL[f].y - ANCHORS[f].y));
const MIN_LENGTH = 0.5; // a finger on a key: the palm moves rather than squeeze it shorter
const RESTING_MIN_LENGTH = 0.65;

const hands = { R: makeHand(whiteIdx(60), HAND_DIR.R), L: makeHand(whiteIdx(55), HAND_DIR.L) };
const handFrame = { R: makeHandFrame(), L: makeHandFrame() };
let lastHandPerf = 0;

function makeHand(anchor, dir) {
  const fingers = [];
  for (let f = 1; f <= 5; f++) fingers[f] = { e: 0, ku: 0, kd: REST_DEPTH[f], glow: 0 };
  const hand = { anchor, target: anchor, fingers };
  snapHand(hand);
  return hand;
}

function makeHandFrame() {
  // active/soon: finger -> key held now / coming up; held: notes down now; next: the hand's next note
  return { active: new Map(), soon: new Map(), held: [], next: null };
}

// The key centre in white-key units
const keyU = (m) => (IS_BLACK[m % 12] ? whiteIdx(m - 1) + 1 : whiteIdx(m) + 0.5);

function snapHand(hand) {
  hand.target = hand.anchor;
  for (let f = 1; f <= 5; f++) {
    const fing = hand.fingers[f];
    fing.e = 0; // 0 = resting with the hand, 1 = on its key
    fing.kd = REST_DEPTH[f];
    fing.glow = 0;
  }
}

// Put each hand where its first note is, so a new song starts with the hands in place
function placeHandsAtStart() {
  for (const side of ["R", "L"]) {
    const first = notes.find((n) => n.hand === side);
    if (first) hands[side].anchor = whiteIdx(first.midi) - HAND_DIR[side] * (first.f - 1);
    snapHand(hands[side]);
  }
}

// Where the hand sits (its thumb's white key) to play key `midi` with finger `f`
const handAnchorFor = (midi, f, dir) => whiteIdx(midi) - dir * (f - 1);
// A finger only reaches for its next key once the palm is this close (in white keys) to where that key needs it,
// so fingers never stretch across the keyboard ahead of the hand.
const HAND_NEAR = 1.25;
// Before a jump the hand lets go of its keys this early, like a pianist does, so it lands on time.
const HAND_LEAVE_MS = 160;

function updateHands(dtMs) {
  const kMove = 1 - Math.exp(-dtMs / 70); // gliding across the keyboard
  const kPress = 1 - Math.exp(-dtMs / 35); // pressing down / lifting up
  for (const side of ["R", "L"]) {
    const hand = hands[side];
    const fr = handFrame[side];
    const dir = HAND_DIR[side];

    // Where the hand is now (its newest key down) and where it goes next
    let cur = null;
    let lastEnd = 0;
    for (const n of fr.held) {
      if (!cur || n.startMs > cur.startMs) cur = n;
      lastEnd = Math.max(lastEnd, n.endMs);
    }
    const next = fr.next;
    const curAt = cur && handAnchorFor(cur.midi, cur.f, dir);
    const nextAt = next && handAnchorFor(next.midi, next.f, dir);
    const leaving =
      cur && next && Math.abs(nextAt - curAt) > HAND_NEAR && lastEnd <= next.startMs + 1 && next.startMs - currentMs <= HAND_LEAVE_MS;
    if (cur && !leaving) hand.target = curAt;
    else if (next) hand.target = nextAt;
    // A hand with nothing to hold keeps out of the way of the other hand while that one is playing:
    // its thumb stays at least one white key short of the other thumb.
    const other = hands[side === "R" ? "L" : "R"];
    if (!cur && handFrame[side === "R" ? "L" : "R"].held.length) {
      const limit = other.anchor + dir; // R stays right of L's thumb, L stays left of R's
      if (dir * (hand.target - limit) < 0) hand.target = limit;
    }
    hand.anchor += (hand.target - hand.anchor) * kMove;

    for (let f = 1; f <= 5; f++) {
      const fing = hand.fingers[f];
      const press = leaving ? undefined : fr.active.get(f);
      let soon = fr.soon.get(f);
      if (soon && Math.abs(handAnchorFor(soon.midi, f, dir) - hand.anchor) > HAND_NEAR) soon = undefined;
      // Another finger is still on that key: wait for it to let go instead of piling onto it
      if (soon && !leaving && [...fr.active].some(([g, m]) => g !== f && m === soon.midi)) soon = undefined;
      const m = press ?? soon?.midi;
      if (m !== undefined) {
        if (fing.e < 0.05) fing.ku = keyU(m); // a finger leaving the rest pose starts at its new key
        fing.ku += (keyU(m) - fing.ku) * kMove;
      }
      fing.aiming = m !== undefined; // only fingers going for a key move the palm
      const targetDepth = press === undefined ? REST_DEPTH[f] : pressDepth(f, IS_BLACK[press % 12]);
      const targetGlow = press !== undefined ? 1 : soon ? soon.prox * 0.55 : 0;
      fing.kd += (targetDepth - fing.kd) * kPress;
      fing.e += ((m !== undefined ? 1 : 0) - fing.e) * (m !== undefined ? kMove : kPress); // let go quickly
      fing.glow += (targetGlow - fing.glow) * kPress;
    }
  }
}

// A point given relative to the middle knuckle (x towards the pinky, y up), placed with the palm's pose
function handPoint(pose, dir, p) {
  const c = Math.cos(pose.th);
  const s = Math.sin(pose.th);
  const mx = dir * p.x;
  return { x: pose.x + c * mx - s * p.y, y: pose.y + s * mx + c * p.y };
}

function anchorPoint(pose, dir, f, flex = pose.flex) {
  if (f !== 1 || !flex) return handPoint(pose, dir, ANCHORS[f]);
  const a = ANCHORS[1];
  const b = ANCHORS[2];
  return handPoint(pose, dir, { x: a.x + (b.x - a.x) * flex, y: a.y + (b.y - a.y) * flex });
}

// How far each finger can reach from its anchor, in hand units. The thumb's is the length of its drawing.
function reachOf(f) {
  if (f === 1) return (1.12 * THUMB_SVG_LENGTH * THUMB_LENGTH_WIDTH) / THUMB_SVG_WIDTH; // the drawing stretches a little
  return [0, 0, 2.75, 2.85, 2.7, 2.45][f];
}
const REACH_MIN_FRACTION = [0, 0.75, 0.3, 0.3, 0.3, 0.3]; // how far a finger can curl in

// Find the palm pose closest to rest that lets every finger on a key reach it
function solvePalm(hand, dir, u0) {
  // Fingers going up onto black keys take the whole hand up with them (the thumb most of all), so the
  // other fingers curl a little instead of the palm bending.
  let lift = 0;
  for (let f = 1; f <= 5; f++) {
    const fing = hand.fingers[f];
    if (!fing.aiming) continue;
    const up = Math.max(0, fing.kd - REST_DEPTH[f] - PRESS_LIFT) * (f === 1 ? 0.45 : 0.6) * Math.min(1, fing.e);
    lift = Math.max(lift, up);
  }
  const rest = { x: hand.anchor + dir * 2 + 0.5 - u0, y: (PALM_Y + lift) * HAND_UNITS_TALL };
  const pose = { x: rest.x, y: rest.y, th: 0, flex: 0 };

  for (let iter = 0; iter < 12; iter++) {
    for (let f = 1; f <= 5; f++) {
      const fing = hand.fingers[f];
      // Resting fingers, and fingers that have just let go, move with the palm and never pull on it
      if (fing.e < 0.02 || !fing.aiming) continue;
      const tip = { x: fing.ku - u0, y: fing.kd * HAND_UNITS_TALL };
      const a = anchorPoint(pose, dir, f);
      const vx = tip.x - a.x;
      const vy = tip.y - a.y;
      const d = Math.hypot(vx, vy) || 1e-6;
      const max = reachOf(f);
      const min = Math.max(max * REACH_MIN_FRACTION[f], MIN_LENGTH * REST_LENGTH[f]);
      const off = d > max ? d - max : d < min ? d - min : 0;
      if (!off) continue;
      let cx = (vx / d) * off * fing.e;
      let cy = (vy / d) * off * fing.e;

      if (f === 1) {
        // First let the thumb's base slide a little towards the index knuckle
        const base = anchorPoint(pose, dir, 1, 0);
        const idx = anchorPoint(pose, dir, 2);
        const ex = idx.x - base.x;
        const ey = idx.y - base.y;
        const along = (cx * ex + cy * ey) / (ex * ex + ey * ey);
        const add = Math.min(Math.max(0, along), THUMB_FLEX_MAX - pose.flex);
        if (add > 0) {
          pose.flex += add;
          cx -= ex * add;
          cy -= ey * add;
        }
      }
      movePalm(pose, dir, a, cx, cy);
    }
    pose.th = Math.max(-PALM_MAX_TURN, Math.min(PALM_MAX_TURN, pose.th));
    pose.x = Math.max(rest.x - PALM_MAX_SLIDE.x, Math.min(rest.x + PALM_MAX_SLIDE.x, pose.x));
    pose.y = Math.max(rest.y - PALM_MAX_SLIDE.down, Math.min(rest.y + PALM_MAX_SLIDE.up, pose.y));
  }
  return pose;
}

// Move anchor point `a` by (cx, cy), sharing the move between sliding and turning the palm
function movePalm(pose, dir, a, cx, cy) {
  const len = Math.hypot(cx, cy);
  if (len < 1e-6) return;
  const pivot = handPoint(pose, dir, PALM_PIVOT);
  const rx = a.x - pivot.x;
  const ry = a.y - pivot.y;
  const nx = cx / len;
  const ny = cy / len;
  const lever = rx * ny - ry * nx;
  const share = len / (1 + (lever * lever) / PALM_INERTIA);
  const dth = (share * lever) / PALM_INERTIA;
  // Turn around the pivot, then slide
  const c = Math.cos(dth);
  const s = Math.sin(dth);
  const ox = pose.x - pivot.x;
  const oy = pose.y - pivot.y;
  pose.x = pivot.x + c * ox - s * oy + nx * share;
  pose.y = pivot.y + s * ox + c * oy + ny * share;
  pose.th += dth;
}

// Fingertips in hand units. Fingers on (or going for) a key are at the key; resting fingers sit where the
// palm puts them, but never on top of a neighbour: between two fingers on keys they fan out evenly (no
// higher than those two), and
// any two neighbours keep at least REST_GAP of a finger's width between their centres (overlapping at most
// a quarter). Only resting fingers move, so a finger on a key always stays on its key.
const REST_GAP = 0.75;
const REST_LEAN = Math.tan((35 * Math.PI) / 180); // how far a resting finger may lean sideways
function fingertips(hand, dir, pose, u0) {
  const tips = [null];
  const held = [false];
  for (let f = 1; f <= 5; f++) {
    const fing = hand.fingers[f];
    const restTip = handPoint(pose, dir, REST_LOCAL[f]);
    const keyTip = { x: fing.ku - u0, y: fing.kd * HAND_UNITS_TALL };
    const e = Math.max(0, Math.min(1, fing.e));
    tips[f] = { x: restTip.x + (keyTip.x - restTip.x) * e, y: restTip.y + (keyTip.y - restTip.y) * e, e };
    held[f] = e >= 0.5;
  }
  // s runs from thumb to pinky for either hand
  const s = (f) => dir * tips[f].x;
  const setS = (f, v) => { tips[f].x = dir * v; };
  for (let f = 2; f <= 5; f++) {
    if (held[f]) continue;
    let lo = f - 1;
    while (lo >= 1 && !held[lo]) lo--;
    let hi = f + 1;
    while (hi <= 5 && !held[hi]) hi++;
    if (lo < 1 || hi > 5) continue;
    const t = (f - lo) / (hi - lo);
    const even = s(lo) + (s(hi) - s(lo)) * t;
    const evenY = tips[lo].y + (tips[hi].y - tips[lo].y) * t; // hovering at its neighbours' height
    const w = 1 - 2 * tips[f].e; // a finger on its way to a key goes its own way
    setS(f, s(f) + (even - s(f)) * w);
    tips[f].y += (Math.min(tips[f].y, evenY) - tips[f].y) * w;
  }
  // A resting finger still points forward from its own knuckle: it may lean sideways only a little
  for (let f = 2; f <= 5; f++) {
    if (held[f]) continue;
    const k = anchorPoint(pose, dir, f);
    const reach = Math.max(0.3, tips[f].y - k.y) * REST_LEAN;
    tips[f].x = Math.max(k.x - reach, Math.min(k.x + reach, tips[f].x));
  }
  const gap = (a, b) => (REST_GAP * (FINGER_WIDTH[a] + FINGER_WIDTH[b])) / 2;
  for (let f = 3; f <= 5; f++) if (!held[f] && s(f) < s(f - 1) + gap(f - 1, f)) setS(f, s(f - 1) + gap(f - 1, f));
  for (let f = 4; f >= 2; f--) if (!held[f] && s(f) > s(f + 1) - gap(f, f + 1)) setS(f, s(f + 1) - gap(f, f + 1));
  // ...and is never squeezed much shorter than at rest: it reaches further forward instead
  for (let f = 2; f <= 5; f++) {
    if (held[f]) continue;
    const k = anchorPoint(pose, dir, f);
    const dx = tips[f].x - k.x;
    const min = RESTING_MIN_LENGTH * REST_LENGTH[f];
    if (Math.abs(dx) < min) tips[f].y = Math.max(tips[f].y, k.y + Math.sqrt(min * min - dx * dx));
  }
  return tips;
}

// Rounded polygon added to the current path
function addRoundedPolygon(pts, r, c = ctx) {
  const n = pts.length;
  c.moveTo((pts[n - 1].x + pts[0].x) / 2, (pts[n - 1].y + pts[0].y) / 2);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    c.arcTo(p.x, p.y, q.x, q.y, r);
  }
  c.closePath();
}

function drawHands(kbBottom, kbH, layout) {
  const k = layout.wKeyW;
  const unitY = kbH / HAND_UNITS_TALL;
  const u0 = whiteIdx(layout.whites[0]);
  const toScreen = (p) => ({ x: p.x * k, y: kbBottom - p.y * unitY });
  const fingerW = (f) => Math.max(6, k * FINGER_WIDTH[f]);

  for (const side of ["L", "R"]) {
    if (trainingHand && side !== trainingHand) continue; // practising the other hand
    const hand = hands[side];
    const dir = HAND_DIR[side];
    const pose = solvePalm(hand, dir, u0);
    const at = (p) => toScreen(handPoint(pose, dir, p));
    const off = (p, dx, dy) => ({ x: p.x + dx, y: p.y + dy });

    const tips = fingertips(hand, dir, pose, u0).map((p) => p && toScreen(p));
    const anchors = [null, 1, 2, 3, 4, 5].map((f) => f && toScreen(anchorPoint(pose, dir, f)));

    // Palm outline through the anchors, a little outside them so the finger roots are covered
    const A = ANCHORS;
    const thumbBase = { x: A[1].x + (A[2].x - A[1].x) * pose.flex, y: A[1].y + (A[2].y - A[1].y) * pose.flex };
    const palm = [
      off(A[2], -0.36, -0.05),
      off(A[2], 0, 0.3),
      off(A[3], 0, 0.32),
      off(A[4], 0, 0.28),
      off(A[5], 0.05, 0.26),
      off(A[5], 0.34, -0.1),
      WRIST[0],
      WRIST[1],
      off(thumbBase, -0.3, -0.05),
    ].map(at);
    const corner = Math.min(14, k * 0.3);

    // The hand's body (palm, thumb, and the web of skin between thumb and index finger) is one shape,
    // drawn opaque on its own layer and then laid down see-through in one go, so nothing double-darkens.
    const thumbW = fingerW(1);
    const thumbM = thumbMatrix(tips[1], anchors[1], thumbW, dir);
    const thumb = thumbShape(thumbM);
    const web = webShape(svgPoint(thumbM, THUMB_INNER_JOINT), svgPoint(thumbM, THUMB_INNER_BASE), anchors[2], tips[2], thumbW, fingerW(2));
    // The whole hand (fingers, then the palm, web and thumb over their roots) is drawn opaque on one layer
    // and laid down see-through in one go: no seams or darker patches where its parts meet or overlap.
    // Fingers on a key are drawn last, on top of their neighbours.
    const layer = handLayer(0);
    const order = [2, 3, 4, 5].sort((a, b) => hand.fingers[a].glow - hand.fingers[b].glow);
    for (const f of order) {
      layer.fillStyle = fingerPaint(layer, f, anchors[f], tips[f]);
      layer.fill(fingerShape(anchors[f], tips[f], fingerW(f)));
    }
    layer.fillStyle = PALM_COLOR;
    layer.beginPath();
    addRoundedPolygon(palm, corner, layer);
    layer.fill();
    layer.fill(web);
    layer.fill(thumb);

    ctx.save();
    ctx.globalAlpha = HAND_ALPHA;
    ctx.drawImage(HAND_LAYERS[0], 0, 0, viewW, viewH);
    // A pressing thumb gets a little brighter, like a pressing finger's tip
    const thumbGlow = Math.max(0, Math.min(1, hand.fingers[1].glow));
    if (thumbGlow > 0.01) {
      ctx.globalAlpha = 0.25 * thumbGlow;
      ctx.fillStyle = PALM_COLOR;
      ctx.fill(thumb);
    }
    ctx.restore();

    for (const f of [1, ...order]) drawFingertip(tips[f].x, tips[f].y, fingerW(5), f, hand.fingers[f].glow);
  }
}

const HAND_ALPHA = 0.62; // see-through enough to read the keys, solid enough to see the hand

// Two offscreen layers the size of the main canvas, cleared and ready to draw on in CSS pixels
const HAND_LAYERS = [document.createElement("canvas"), document.createElement("canvas")];
function handLayer(i) {
  const cv = HAND_LAYERS[i];
  if (cv.width !== canvas.width || cv.height !== canvas.height) {
    cv.width = canvas.width;
    cv.height = canvas.height;
  }
  const c = cv.getContext("2d");
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, cv.width, cv.height);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  return c;
}

// The web of skin between the thumb and the index finger: from the thumb's inner joint it dips gently in a
// curve and comes back up to the side of the index finger just above its knuckle, then runs down through
// the palm to where the thumb's base meets it (like the outline in the skeleton reference).
function webShape(thumbJoint, thumbInnerBase, indexBase, indexTip, thumbW, indexW) {
  const bx = indexTip.x - indexBase.x;
  const by = indexTip.y - indexBase.y;
  const bl = Math.hypot(bx, by) || 1;
  const ux = bx / bl; // along the index finger
  const uy = by / bl;
  let px = -uy; // across the index finger, towards the thumb
  let py = ux;
  if ((thumbJoint.x - indexBase.x) * px + (thumbJoint.y - indexBase.y) * py < 0) {
    px = -px;
    py = -py;
  }
  const onIndex = {
    x: indexBase.x + ux * indexW * 0.6 + px * indexW * 0.5,
    y: indexBase.y + uy * indexW * 0.6 + py * indexW * 0.5,
  };
  const dip = {
    x: (thumbJoint.x + onIndex.x) / 2 - ux * thumbW * 0.4,
    y: (thumbJoint.y + onIndex.y) / 2 - uy * thumbW * 0.4,
  };
  const path = new Path2D();
  path.moveTo(thumbInnerBase.x, thumbInnerBase.y);
  path.lineTo(thumbJoint.x, thumbJoint.y);
  path.quadraticCurveTo(dip.x, dip.y, onIndex.x, onIndex.y);
  path.lineTo(indexBase.x, indexBase.y);
  path.closePath();
  return path;
}

// The thumb: the exact outline from the thumb SVG (viewBox 0 0 27 62), drawn for a right hand.
// Rounded tip at the top left, straight top bone, then the joint bends into the wider base at the right,
// which joins the palm. The left hand uses it mirrored.
const THUMB_PATH = new Path2D(
  "M0 3.67944V25.9802C0 28.3673 0.853924 30.6757 2.40744 32.4881L27 61.1794V41.1794L12.5 25.1794V12.1794" +
    "C12.5 7.37471 11.0277 1.613 3.97774 0.0734268C1.81946 -0.397897 0 1.4703 0 3.67944Z"
);
const THUMB_SVG_WIDTH = 12.5; // width of the top bone in SVG units
const THUMB_TIP = { x: 6.25, y: 6.5 }; // fingertip centre in SVG units
const THUMB_BASE = { x: 27, y: 51.2 }; // middle of the base edge, where the thumb joins the palm
const THUMB_SVG_LENGTH = Math.hypot(THUMB_BASE.x - THUMB_TIP.x, THUMB_BASE.y - THUMB_TIP.y);

// The thumb's outline, from fingertip centre `tip` to its base joint `base` (screen points), top bone `w` pixels wide.
// The drawing turns to point from base to tip, and stretches a little along its length if needed.
function thumbMatrix(tip, base, w, dir) {
  const scale = w / THUMB_SVG_WIDTH;
  const longer = THUMB_LENGTH_WIDTH / FINGER_WIDTH[1]; // drawn slimmer than its length's width
  const svgX = dir * (THUMB_BASE.x - THUMB_TIP.x) * scale;
  const svgY = (THUMB_BASE.y - THUMB_TIP.y) * scale;
  const wx = base.x - tip.x;
  const wy = base.y - tip.y;
  const stretch = Math.max(0.7 * longer, Math.min(1.3 * longer, Math.hypot(wx, wy) / Math.hypot(svgX, svgY)));
  const toDeg = 180 / Math.PI;
  return new DOMMatrix()
    .translate(tip.x, tip.y)
    .rotate(Math.atan2(wy, wx) * toDeg)
    .scale(stretch, 1)
    .rotate(-Math.atan2(svgY, svgX) * toDeg)
    .scale(dir * scale, scale)
    .translate(-THUMB_TIP.x, -THUMB_TIP.y);
}

function thumbShape(matrix) {
  const path = new Path2D();
  path.addPath(THUMB_PATH, matrix);
  return path;
}

// Points on the thumb drawing's inner (palm-side) edge: the joint, and where the base meets the palm
const THUMB_INNER_JOINT = { x: 12.5, y: 25.18 };
const THUMB_INNER_BASE = { x: 27, y: 41.18 };
const svgPoint = (matrix, p) => {
  const q = matrix.transformPoint(new DOMPoint(p.x, p.y));
  return { x: q.x, y: q.y };
};

// A finger's outline: a capsule from its knuckle to its fingertip, `w` pixels wide
function fingerShape(base, tip, w) {
  const r = w / 2;
  const a = Math.atan2(tip.y - base.y, tip.x - base.x);
  const path = new Path2D();
  path.arc(tip.x, tip.y, r, a - Math.PI / 2, a + Math.PI / 2);
  path.arc(base.x, base.y, r, a + Math.PI / 2, a + (Math.PI * 3) / 2);
  path.closePath();
  return path;
}

// The palm shares the thumb's colour; each finger blends from its own colour into it near the knuckle
const PALM_COLOR = FINGER_COLORS[1];

// A finger's colour: its own towards the tip, turning into the palm's colour towards the knuckle
function fingerPaint(c, f, base, tip) {
  const color = FINGER_COLORS[f];
  if (color === PALM_COLOR) return color;
  const paint = c.createLinearGradient(base.x, base.y, tip.x, tip.y);
  paint.addColorStop(0, PALM_COLOR);
  paint.addColorStop(0.2, PALM_COLOR);
  paint.addColorStop(0.55, color);
  paint.addColorStop(1, color);
  return paint;
}

// The fingertip mark: a faint ring while resting, a solid glowing circle with the finger number when pressing.
// Never wider than the finger (ring included), so a pressing tip stands out from its neighbours.
function drawFingertip(tx, ty, width, f, glow) {
  const color = FINGER_COLORS[f];
  const g = Math.max(0, Math.min(1, glow));
  const r = Math.max(2, width * (0.3 + 0.2 * g) - 1);
  ctx.save();
  ctx.beginPath();
  ctx.arc(tx, ty, r, 0, Math.PI * 2);
  if (g > 0.5) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 16 * g;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#f8fafc";
    ctx.stroke();
    if (r >= 6) {
      ctx.fillStyle = "#0b0e14";
      ctx.font = `800 ${Math.round(r * 1.15)}px system-ui`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(f), tx, ty + 0.5);
    }
  } else {
    ctx.globalAlpha = 0.55 + 0.45 * g * 2;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.restore();
}

function drawKeyboard(y0, height, layout) {
  ctx.fillStyle = "#090c12"; // the dark frame around the keys
  ctx.fillRect(0, y0, viewW, height);

  const bKeyH = height * (1 - BLACK_KEY_FRONT);

  for (const m of layout.whites) {
    const { x, w } = layout.keys.get(m);
    const active = activeMidis.get(m);
    const up = upcomingMidis.get(m);

    // With the hands shown the keys stay neutral (the fingers show which finger plays) and pressed white
    // keys go darker; without them a pressed key takes its finger's colour
    if (active) ctx.fillStyle = handsShown ? COLORS.keyWhitePressed : active.color;
    else if (up) ctx.fillStyle = COLORS.keyWhiteSoon;
    else ctx.fillStyle = COLORS.keyWhite;

    ctx.fillRect(x + 0.5, y0 + 2, w - 1, height - 3);

    if (m % 12 === 0) {
      ctx.fillStyle = "#475569";
      ctx.font = "700 10px system-ui";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(midiName(m), x + w * 0.5, y0 + height - 5);
    }
  }

  for (const [m, k] of layout.keys) {
    if (!k.black) continue;
    const active = activeMidis.get(m);
    const up = upcomingMidis.get(m);

    // Pressed black keys go brighter (or take their finger's colour)
    if (active) ctx.fillStyle = handsShown ? COLORS.keyBlackPressed : active.color;
    else if (up) ctx.fillStyle = COLORS.keyBlackSoon;
    else ctx.fillStyle = COLORS.keyBlack;

    ctx.fillRect(k.x, y0 + 2, k.w, bKeyH);
    ctx.strokeStyle = "#020617";
    ctx.lineWidth = 1;
    ctx.strokeRect(k.x, y0 + 2, k.w, bKeyH);

  }
}

// Finger / mouse drag scrubbing: the notes follow your finger up and down
let dragId = null;
let dragStartY = 0;
let dragStartMs = 0;
let wasPlayingBeforeDrag = false;

canvas.addEventListener("pointerdown", (e) => {
  if (dragId !== null) return;
  dragId = e.pointerId;
  dragStartY = e.clientY;
  dragStartMs = currentMs;
  wasPlayingBeforeDrag = playing;
  if (playing) pause();
  canvas.classList.add("scrubbing");
  canvas.setPointerCapture(dragId);
});

canvas.addEventListener("pointermove", (e) => {
  if (e.pointerId !== dragId) return;
  const pxPerMs = stageLayout().rollH / aheadMs;
  const dy = e.clientY - dragStartY;
  seekTo(dragStartMs + dy / pxPerMs); // drag down = notes move down = forward in time
});

function endScrub(e) {
  if (e.pointerId !== dragId) return;
  dragId = null;
  canvas.classList.remove("scrubbing");
  if (wasPlayingBeforeDrag) play();
}

canvas.addEventListener("pointerup", endScrub);
canvas.addEventListener("pointercancel", endScrub);

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  seekTo(currentMs - e.deltaY * 3); // like dragging: notes follow the scroll
}, { passive: false });

// Dragging the progress line jumps straight to that point in the song: bottom = start, top = end.
// Much faster than dragging the notes for long moves.
let barDragId = null;
let wasPlayingBeforeBarDrag = false;

function seekToBarY(clientY) {
  const rect = progress.getBoundingClientRect();
  const frac = 1 - (clientY - rect.top) / Math.max(1, rect.height);
  seekTo(Math.min(1, Math.max(0, frac)) * totalMs);
  progressLabel.textContent = formatTime(currentMs).replace(/\.\d$/, "");
  // Kept fully inside the notes area, even with the finger at either end.
  const half = progressLabel.offsetHeight / 2 + 2;
  const labelY = Math.min(rect.height - half, Math.max(half, clientY - rect.top));
  progressLabel.style.top = `${Math.round(labelY)}px`;
}

progress.addEventListener("pointerdown", (e) => {
  if (barDragId !== null) return;
  e.preventDefault();
  barDragId = e.pointerId;
  wasPlayingBeforeBarDrag = playing;
  if (playing) pause();
  progress.classList.add("dragging");
  progress.setPointerCapture(barDragId);
  seekToBarY(e.clientY);
});

progress.addEventListener("pointermove", (e) => {
  if (e.pointerId === barDragId) seekToBarY(e.clientY);
});

function endBarDrag(e) {
  if (e.pointerId !== barDragId) return;
  barDragId = null;
  progress.classList.remove("dragging");
  if (wasPlayingBeforeBarDrag) play();
}

progress.addEventListener("pointerup", endBarDrag);
progress.addEventListener("pointercancel", endBarDrag);

// ---- Songs ----
// Each song is its own file in songs/ that calls addSong({ notes: [...] }).
// A song can also name its recording, a file in songs/: addSong({ audio: "name.m4a", notes: [...] }).
// songs/list.js says which songs appear in the dropdown.
// Songs load as <script> tags (not fetch) so the app also works opened straight from disk.
// ---- Training mode ----
// Practise the song in parts, the way the teacher does: the chosen parts play round and round.
// The button turns it on with the part being played; "next" adds the next part to the round (1, then 1-2,
// 1-3 ...), "previous" takes the last one off, "first" ... "fourth" picks one part, "all parts" takes them
// all, and "play" / "again" / "from the start" go back to the start of the round without changing it.
// "left hand" / "right hand" leave only that hand (the other is hidden and silent), "both hands" both.
// A song can list its parts ("phrases" in its file); one that doesn't is cut into parts of about 8 seconds.
const TRAINING_LEAD_MS = 900; // each round starts a little early, so the first notes fall into view
let training = false;
let trainingHand = ""; // "" for both hands, else "L" or "R"
let phraseFrom = 0; // the round: parts phraseFrom..phraseTo
let phraseTo = 0;
let phrases = [{ startMs: 0, endMs: 1 }];
const trainBtn = document.getElementById("trainBtn");
const trainBadge = trainBtn?.querySelector(".train-badge");

function setPhrases(list) {
  phrases = (Array.isArray(list) ? list : [])
    .map((p) => ({ startMs: Number(p.startMs), endMs: Number(p.endMs) }))
    .filter((p) => p.endMs > p.startMs);
  if (!phrases.length) {
    let start = notes.length ? notes[0].startMs : 0;
    let end = start + 1;
    for (const n of notes) {
      if (n.startMs - start >= 8000) {
        phrases.push({ startMs: start, endMs: n.startMs });
        start = n.startMs;
      }
      end = Math.max(end, n.endMs);
    }
    phrases.push({ startMs: start, endMs: end });
  }
  phraseFrom = phraseTo = 0;
}

function phraseAt(ms) {
  const i = phrases.findIndex((p) => ms < p.endMs);
  return i < 0 ? phrases.length - 1 : i;
}

const loopStart = () => Math.max(0, phrases[phraseFrom].startMs - TRAINING_LEAD_MS);
const loopEnd = () => phrases[phraseTo].endMs;

// Whether a note is part of what plays (and shows) right now
function inPractice(n) {
  if (trainingHand && n.hand !== trainingHand) return false;
  if (!training) return true;
  return n.startMs >= phrases[phraseFrom].startMs - 5 && n.startMs < phrases[phraseTo].endMs - 5;
}

const TRAINING_TEXT = {
  en: { part: "Part", parts: "Parts", all: "All parts", of: "of", off: "Training off", L: "left hand", R: "right hand", both: "both hands" },
  he: { part: "חלק", parts: "חלקים", all: "כל החלקים", of: "מתוך", off: "התרגול כבוי", L: "יד שמאל", R: "יד ימין", both: "שתי ידיים" },
};
const voiceLang = () => {
  try { return localStorage.getItem("piano-guide-voice-lang") === "he" ? "he" : "en"; } catch (_) { return "en"; }
};
// "Part 2", "Parts 1-3" or "All parts"
function partsLabel(lang = voiceLang()) {
  const t = TRAINING_TEXT[lang];
  if (phraseFrom === 0 && phraseTo === phrases.length - 1 && phrases.length > 1) return t.all;
  if (phraseFrom === phraseTo) return `${t.part} ${phraseFrom + 1}`;
  return `${t.parts} ${phraseFrom + 1}-${phraseTo + 1}`;
}

let statusTimer = 0;
function showTrainingStatus() {
  const lang = voiceLang();
  const t = TRAINING_TEXT[lang];
  const all = phraseFrom === 0 && phraseTo === phrases.length - 1;
  const parts = all ? partsLabel(lang) : `${partsLabel(lang)} ${t.of} ${phrases.length}`;
  const text = training ? `${parts} · ${t[trainingHand || "both"]}` : t.off;
  const toast = document.getElementById("voiceToast");
  toast.textContent = text;
  toast.dir = "auto";
  toast.classList.add("show");
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => toast.classList.remove("show"), 2000);
}

function trainingChanged() {
  if (trainBtn) {
    trainBtn.classList.toggle("on", training);
    trainBtn.setAttribute("aria-pressed", String(training));
    const range = phraseFrom === phraseTo ? `${phraseFrom + 1}` : `${phraseFrom + 1}-${phraseTo + 1}`;
    trainBadge.textContent = training ? range + (trainingHand ? ` ${trainingHand}` : "") : "";
  }
  showTrainingStatus();
}

// The round's parts (indices), played from their start
function setParts(from, to) {
  const last = phrases.length - 1;
  phraseFrom = Math.max(0, Math.min(last, from));
  phraseTo = Math.max(phraseFrom, Math.min(last, to));
  training = true;
  seekTo(loopStart());
  if (!playing) play();
  trainingChanged();
}

function setTraining(on) {
  if (on) return setParts(phraseAt(currentMs + 1), phraseAt(currentMs + 1));
  training = false;
  trainingHand = "";
  trainingChanged();
}

// "L", "R" or "" (both); starts training if it was off
function setTrainingHand(hand) {
  trainingHand = hand;
  stopAllVoices();
  if (!training) setTraining(true);
  else trainingChanged();
}

// "next" adds the next part to the round; "previous" takes the last one off (or steps back from a single part)
function stepPhrase(d) {
  if (!training) return setTraining(true);
  if (d > 0) setParts(phraseFrom, phraseTo + 1);
  else if (phraseTo > phraseFrom) setParts(phraseFrom, phraseTo - 1);
  else setParts(phraseFrom - 1, phraseFrom - 1);
}

// One part (1-based, as spoken), or every part
const playPart = (n) => setParts(n - 1, n - 1);
const playAllParts = () => setParts(0, phrases.length - 1);

// "play", "again", "from the start" while training: the start of the same round
function restartRound() {
  seekTo(loopStart());
  if (!playing) play();
}

trainBtn?.addEventListener("click", () => setTraining(!training));

const songCache = new Map(); // dropdown value -> array of notes
const songAudio = new Map(); // song file -> its recording's file name, for the songs that have one
const songPhrases = new Map(); // song file -> its practice phrases [{ startMs, endMs }], for the songs that list them
const SEEN_STORAGE_KEY = "pianoGuide.newestSeen";
let currentSongKey = "";
let songRequest = 0;

window.addSong = (song) => {
  const file = document.currentScript?.dataset.songFile;
  if (!file) return;
  songCache.set(file, Array.isArray(song) ? song : song?.notes || []);
  if (song?.audio) songAudio.set(file, String(song.audio));
  if (Array.isArray(song?.phrases)) songPhrases.set(file, song.phrases);
};

function fetchSong(file) {
  if (songCache.has(file)) return Promise.resolve(songCache.get(file));
  return new Promise((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = `./songs/${encodeURIComponent(file)}?t=${Date.now()}`; // always read the latest edit
    tag.dataset.songFile = file;
    tag.onload = () => {
      tag.remove();
      if (songCache.has(file)) resolve(songCache.get(file));
      else reject(new Error(`songs/${file} loaded but did not call addSong(...). Check it for a typo.`));
    };
    tag.onerror = () => {
      tag.remove();
      reject(new Error(`Could not find songs/${file}. Check the file name in songs/list.js.`));
    };
    document.head.appendChild(tag);
  });
}

function showSong(key, songNotes) {
  songRequest++; // a song still loading from the dropdown must not replace this one
  pause();
  if (mediaEl && !mediaUrl) clearMedia(); // the previous song's own recording; a dropped one stays
  loadNotes(songNotes);
  setPhrases(songPhrases.get(key));
  seekTo(0);
  currentSongKey = key;
  songSelect.value = key;
}

async function selectSong(file) {
  const req = ++songRequest;
  try {
    const songNotes = await fetchSong(file);
    if (req !== songRequest) return;
    clearMedia(); // the audio belonged to the previous song
    showSong(file, songNotes);
    if (songAudio.has(file)) loadMedia(`./songs/${encodeURIComponent(songAudio.get(file))}`);
    try { localStorage.setItem(SONG_STORAGE_KEY, file); } catch (_) {}
  } catch (err) {
    if (req !== songRequest) return;
    songSelect.value = currentSongKey;
    alert(err.message);
  }
}

function initSongs() {
  const list = typeof SONG_LIST !== "undefined" && Array.isArray(SONG_LIST) ? SONG_LIST : [];
  for (const s of list) songSelect.add(new Option(s.title || s.file, s.file));

  if (!list.length) {
    songSelect.add(new Option("No songs yet", ""));
    songSelect.disabled = true;
    return;
  }

  let saved = null;
  let seen = 0;
  try {
    saved = localStorage.getItem(SONG_STORAGE_KEY);
    seen = Number(localStorage.getItem(SEEN_STORAGE_KEY)) || 0;
  } catch (_) {}
  // A song added since the last visit (./add-song stamps it with "added") opens by itself, once.
  const newest = list.reduce((a, s) => ((s.added || 0) > (a?.added || 0) ? s : a), null);
  let first = list.some((s) => s.file === saved) ? saved : list[0].file;
  if (newest && newest.added > seen) {
    first = newest.file;
    try { localStorage.setItem(SEEN_STORAGE_KEY, String(newest.added)); } catch (_) {}
  }
  songSelect.value = first;
  selectSong(first);
}

function addDroppedSong(name, songNotes) {
  const key = `dropped:${name}`;
  songCache.set(key, songNotes);
  if (![...songSelect.options].some((o) => o.value === key)) {
    songSelect.disabled = false;
    [...songSelect.options].filter((o) => !o.value).forEach((o) => o.remove());
    songSelect.add(new Option(`${name.replace(/\.json$/i, "")} (dropped)`, key));
  }
  showSong(key, songNotes);
}

async function handleFiles(fileList) {
  for (const file of fileList) {
    if (file.name.toLowerCase().endsWith(".json")) {
      try {
        const parsed = JSON.parse(await file.text());
        const songNotes = Array.isArray(parsed) ? parsed : parsed?.notes;
        if (Array.isArray(songNotes)) addDroppedSong(file.name, songNotes);
        else alert("That .json has no notes in it.");
      } catch (_) {
        alert("Invalid notes.json file.");
      }
    } else if (
      file.type.startsWith("audio/") ||
      file.type.startsWith("video/") ||
      /\.(wav|mp3|m4a|mov|mp4|ogg)$/i.test(file.name)
    ) {
      loadMediaFile(file);
    }
  }
}

volumeRange.addEventListener("input", () => setVolume(Number(volumeRange.value)));

songSelect.addEventListener("change", () => {
  songSelect.blur(); // so Space plays instead of reopening the dropdown
  const key = songSelect.value;
  if (songCache.has(key) && key.startsWith("dropped:")) showSong(key, songCache.get(key));
  else selectSong(key);
});

window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
  if (e.code === "Space") {
    e.preventDefault();
    togglePlay();
  } else if (e.key.toLowerCase() === "m") {
    // M mutes, and brings back the previous volume
    if (soundOn) {
      volumeBeforeMute = volumePct;
      setVolume(0);
    } else {
      setVolume(volumeBeforeMute || 100);
    }
  } else if (e.key.toLowerCase() === "r") {
    restart();
  }
});

["dragenter", "dragover"].forEach((ev) =>
  stage.addEventListener(ev, (e) => {
    e.preventDefault();
    stage.classList.add("dragging");
  })
);
["dragleave", "drop"].forEach((ev) =>
  stage.addEventListener(ev, (e) => {
    e.preventDefault();
    stage.classList.remove("dragging");
    if (ev === "drop" && e.dataTransfer?.files?.length) {
      handleFiles(e.dataTransfer.files);
    }
  })
);

new ResizeObserver(resizeCanvas).observe(stage);

let savedVolume = null;
try { savedVolume = localStorage.getItem(VOLUME_STORAGE_KEY); } catch (_) {}
setVolume(savedVolume === null ? 100 : Number(savedVolume) || 0);

initSongs();
fetchPianoSamples();
resizeCanvas();
requestAnimationFrame(drawFrame);
