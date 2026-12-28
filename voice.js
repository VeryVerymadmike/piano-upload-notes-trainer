// ---- Voice control ----
// Hands-free commands while playing the piano:
//   "play" / "start" / "continue" -> play from where it is      "stop" / "pause" -> pause
//   "back"  -> back 10 s (or to the start if less than 10 s in)
//   "skip" / "forward" -> forward 10 s    "restart" / "reset" -> from the beginning, and play
//   "slow" / "slower" -> 1x -> 0.5x -> 0.25x (stays there)
//   "fast" / "faster" -> 0.25x -> 0.5x -> 1x (stays there)
//   "hands off" / "hands on" -> hide or show the hands
//   and everyday ways to say them: "start over", "one more time", "too fast", "go back" (PHRASES below)
// While training (its button): "left hand" / "right hand" / "both hands", "next" / "previous", "first" ...
//   "fourth", "all parts", and "play" / "again" / "from the start" for the start of the round (script.js)
// The same in Hebrew (the switch in the info popup picks the language the mic listens for).
// On from the start; the round button at the top right turns it off and on.
// Its red dot pulses only while the mic is allowed and actually listening.
// Uses the browser's Web Speech API (Chrome, Edge, Safari). Needs HTTPS or localhost.
// Loaded after script.js, so it uses play(), pause(), seekTo(), currentMs, totalMs and playing from there.
(() => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voiceBtn = document.getElementById("voiceBtn");
  const toast = document.getElementById("voiceToast");
  const stageEl = document.getElementById("stage");
  const JUMP_MS = 10000;
  const SPEED_STEPS = [0.25, 0.5, 1]; // what "slow" and "fast" step through; 1 is normal speed

  if (!SpeechRecognition) {
    voiceBtn.hidden = true;
    return;
  }

  // Words the recogniser may give for each command (it sometimes hears "pause" or "skipped").
  const WORDS = {
    play: "play", plays: "play", played: "play", playing: "play", start: "play", started: "play", starting: "play",
    resume: "resume", resumes: "resume", resumed: "resume", unpause: "resume",
    continue: "resume", continues: "resume", continued: "resume", continuing: "resume",
    again: "again", repeat: "again", repeats: "again", repeated: "again", replay: "again",
    stop: "stop", stopped: "stop", stopping: "stop", pause: "stop", paused: "stop", pausing: "stop",
    halt: "stop", wait: "stop", freeze: "stop", enough: "stop",
    back: "back", backward: "back", backwards: "back", rewind: "back", return: "back",
    skip: "skip", skipped: "skip", skipping: "skip", forward: "skip", forwards: "skip", ahead: "skip", jump: "skip", advance: "skip",
    restart: "restart", restarts: "restart", restarting: "restart", reset: "restart", resets: "restart", beginning: "restart",
    slow: "slow", slower: "slow", slowly: "slow", slowdown: "slow",
    fast: "fast", faster: "fast", quick: "fast", quicker: "fast", quickly: "fast",
    // Training ("left hand" is heard as "left", "both hands" as "both")
    left: "handLeft", right: "handRight", both: "handBoth", together: "handBoth",
    lefthand: "handLeft", righthand: "handRight",
    next: "next", following: "next", another: "next", previous: "previous", previously: "previous", prior: "previous",
    all: "allParts", whole: "allParts", everything: "allParts", entire: "allParts",
  };
  // Spoken softly, words often come back slightly wrong; these are the usual sound-alikes
  const SOUND_ALIKES = {
    play: ["pay", "plate", "clay", "blay", "plae", "player"],
    start: ["star", "stars", "starts"],
    stop: ["top", "stops", "stomp", "stopp", "stob", "stub"],
    pause: ["paws", "pose", "pauses"],
    back: ["bag", "pack", "backs", "beck"],
    skip: ["skit", "skips"],
    again: ["agen", "agin", "gain", "against"],
    restart: ["restarted", "begin"],
    slow: ["snow", "flow", "slows", "slowed", "lower", "flower"],
    fast: ["past", "fist", "fest", "foster"],
    left: ["lift", "loft", "laughed", "lefts"],
    right: ["write", "rite", "wright", "ride", "bright", "rights", "light"],
    both: ["boat", "booth", "boath", "bolt"],
    next: ["nest", "text", "necks", "neck", "nix", "nexus"],
    previous: ["previews", "prev", "precious"],
    more: ["moore", "mower", "mor"],
    all: ["awl"],
  };
  for (const [word, likes] of Object.entries(SOUND_ALIKES)) {
    for (const like of likes) if (!WORDS[like]) WORDS[like] = WORDS[word] || word; // "more" and "again" are handled below
  }
  // English commands of several words, where the words one by one would do something else or nothing
  // ("fast forward" is not "fast", "from the top" is not "stop"). Compared without the FILLERS.
  // [phrases, command, what the first word alone may already have done while the sentence was being heard]
  const FILLERS = new Set(["the", "a", "an", "my", "me", "it", "your", "please", "just", "ok", "okay", "now", "lets", "can", "you", "could"]);
  const PHRASES = [
    [["start over", "start from start", "start from top"], "restart", "play"],
    [["from start", "from top", "from scratch", "to start", "to top", "do over", "re start", "begin again"], "restart"],
    [["back to start", "back to top", "back to beginning"], "restart", "back"],
    [["one more time", "1 more time", "once more time", "once more", "one more go", "another time", "another go"], "again"],
    [["one more", "1 more", "add another", "add one", "add 1"], "next"],
    [["keep going", "keep playing", "go on", "carry on", "dont stop"], "resume"],
    [["go ahead"], "play"],
    [["hold on", "hold on second", "hold up", "wait second", "one second", "1 second"], "stop"],
    [["fast forward"], "skip"],
    [["skip back", "jump back"], "back"],
    [["too fast", "not so fast", "less fast", "speed down"], "slow"],
    [["too slow", "not so slow", "less slow", "speed up", "hurry up"], "fast"],
    [["two hands", "2 hands", "to hands", "too hands"], "handBoth"],
    [["left and right"], "handBoth", "handLeft"],
    [["right and left"], "handBoth", "handRight"],
    [["last part", "last one", "part before", "one before"], "previous"],
    [["full song", "every part"], "allParts"],
    [["turn off hands", "switch off hands"], "handsOff"],
    [["turn on hands", "switch on hands", "hands back"], "handsOn"],
    [["all right"], null], // just talk
  ].flatMap(([list, cmd, early]) => list.map((p) => ({ words: p.split(" "), cmd, early })))
    .sort((a, b) => b.words.length - a.words.length); // the longest match wins
  // Beginnings of those that wait a moment for the next word, because acting on them at once would be wrong
  const WAIT_FOR_MORE = new Set(["fast", "all", "one", "1", "one more", "1 more", "another", "add", "two", "2", "hold on"]);
  // In training "back" takes a part off, so there it waits too
  const WAIT_IN_TRAINING = new Set(["back", "back to"]);
  // The same commands in Hebrew, with the forms people say them in (to a man or a woman, "you'll ...")
  const WORDS_HE = {
    play: ["נגן", "תנגן", "נגני", "תנגני", "נגנו", "פליי", "לנגן", "מנגן", "ניגון", "נגינה", "נגנן"],
    resume: ["המשך", "תמשיך", "המשיכי", "תמשיכי", "נמשיך", "ממשיכים", "להמשיך"],
    again: ["שוב", "שובה"],
    allParts: ["הכל", "הכול", "כולם", "כולו", "אכל"],
    stop: ["עצור", "תעצור", "עצרי", "תעצרי", "עצירה", "הפסק", "תפסיק", "הפסיקי", "תפסיקי", "סטופ", "עצר", "עוצר", "אצור", "עצרו", "פסק", "הפסקה", "תפסיקו"],
    back: ["אחורה", "אחורנית", "חזור", "תחזור", "חזרי", "תחזרי", "אחור", "אחורא"],
    skip: ["קדימה", "דלג", "תדלג", "דלגי", "תדלגי", "הלאה", "קדימא", "כדימה", "דילוג"],
    restart: ["מההתחלה", "מהתחלה", "התחלה", "להתחלה", "מחדש", "אתחל", "התחל", "תתחיל", "התחילי", "תתחילי", "התחלי", "תתחילו", "התחילו"],
    slow: ["לאט", "איטי", "האט", "תאט", "להאט", "לעט", "לאטה", "אט"],
    fast: ["מהר", "מהיר", "האץ", "תאיץ", "מהרי", "מהרה", "מאהר"],
    handLeft: ["שמאל", "שמאלה", "שמאלית", "לשמאל", "שמאלי", "השמאל", "השמאלית", "בשמאל", "סמאל"],
    handRight: ["ימין", "ימינה", "ימנית", "לימין", "ימני", "הימין", "הימנית", "בימין", "אמין"],
    handBoth: ["ביחד", "יחד", "שתיהן", "שתי"],
    next: ["הבא", "הבאה"],
    previous: ["הקודם", "הקודמת", "קודם"],
  };
  const HEBREW = {};
  for (const [cmd, list] of Object.entries(WORDS_HE)) for (const w of list) HEBREW[w] = cmd;
  // "בלי ידיים" / "ללא ידיים" hides the hands, "עם ידיים" shows them (also "הסתר ידיים", "הראה ידיים")
  const HANDS_HE = new Set(["ידיים", "ידים", "הידיים", "הידים"]);
  const HANDS_HE_BEFORE = {
    בלי: "handsOff", בלא: "handsOff", הסתר: "handsOff", תסתיר: "handsOff", הסתירי: "handsOff", תסתירי: "handsOff",
    ללא: "handsOff", אין: "handsOff",
    עם: "handsOn", הראה: "handsOn", תראה: "handsOn", הראי: "handsOn", תראי: "handsOn", החזר: "handsOn", תחזיר: "handsOn",
  };
  // Hebrew glues "and" (ו) and "that" (ש) to the next word: "ותעצור" is "and stop"
  const hebrewCmd = (w) => HEBREW[w] || (/^[וש]/.test(w) ? HEBREW[w.slice(1)] : undefined);

  // "נגן" is sometimes heard as "כן", "מגן" or "גן". Those are also everyday words, so they mean play only as
  // the whole sentence and while the song is paused.
  const PLAY_HE_ALONE = new Set(["כן", "מגן", "גן"]);
  // The same for "עצור", while the song plays
  const STOP_HE_ALONE = new Set(["תור", "אור", "דור", "סגור"]);

  // Two-word commands: "hands" (or how it is often heard) followed by "off" or "on"
  const HANDS_WORDS = new Set(["hands", "hand", "hans"]);
  const HANDS_NEXT = { off: "handsOff", of: "handsOff", on: "handsOn" };
  // ...or preceded by a word: "no hands", "without hands", "hide hands" / "show hands", "with hands"
  const HANDS_BEFORE = { no: "handsOff", without: "handsOff", hide: "handsOff", remove: "handsOff", show: "handsOn", with: "handsOn" };
  // Parts in training: "first" ... "sixth" (also "1st"), "part two" / "part 2"; Hebrew ordinals ("שני"),
  // or "חלק" / "קטע" with a number ("חלק 2", "קטע שתיים")
  const ORDINALS = {
    first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, forth: 4, "4th": 4, fifth: 5, "5th": 5, sixth: 6, "6th": 6,
    ראשון: 1, ראשונה: 1, שני: 2, שנייה: 2, שניה: 2, שלישי: 3, שלישית: 3, רביעי: 4, רביעית: 4, חמישי: 5, חמישית: 5, שישי: 6, שישית: 6,
    seconds: 2, fort: 4, fourths: 4, firsts: 1, thirds: 3, רשון: 1,
  };
  // "הראשון", "השני" ... ("the first"): the same parts
  for (const w of Object.keys(ORDINALS)) if (/^[\u05D0-\u05EA]/.test(w) && w !== "רשון") ORDINALS[`ה${w}`] = ORDINALS[w];
  const PART_WORDS = new Set(["part", "parts", "phrase", "section", "number", "park", "port", "חלק", "החלק", "בחלק", "לחלק", "קטע", "הקטע", "בקטע", "לקטע"]);
  const NUMBERS = {
    1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, one: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, six: 6,
    won: 1, tree: 3, free: 3,
    אחד: 1, אחת: 1, שתיים: 2, שניים: 2, שתים: 2, שלוש: 3, שלושה: 3, ארבע: 4, ארבעה: 4, חמש: 5, חמישה: 5, שש: 6, שישה: 6,
  };
  // Said alone, a Hebrew number is a part too ("שלוש"), as is a number the recogniser writes as a digit
  const NUMBERS_ALONE = new Set(["1", "2", "3", "4", "5", "6", "שתיים", "שתים", "שלוש", "ארבע", "חמש", "שש"]);
  // English numbers alone: "three" is a part, but not when counting aloud ("one two three four").
  // The ones that are also everyday words count only when nothing else was said.
  const NUMBERS_EN = new Set(["1", "2", "3", "4", "5", "6", "two", "three", "four", "five", "six"]);
  const NUMBERS_EN_ONLY = new Set(["one", "won", "to", "too", "tree", "free", "for"]);
  // "more", "add more", "עוד", "הוסף עוד", "עוד חלק": add the next part (once, however many of these words)
  const MORE_WORDS = new Set(["more", "moore", "mower", "mor", "add", "ad", "עוד", "הוסף", "תוסיף", "הוסיפי", "תוסיפי", "להוסיף", "אוד", "הוסיף", "מור"]);
  // "כל החלקים", "כל השיר" ... = all parts; "עוד פעם" = again
  const ALL_HE_NEXT = new Set(["החלקים", "הקטעים", "השיר", "חלקים", "קטעים"]);
  const HANDS_LABEL = {
    en: { handsOff: "Hands off", handsOn: "Hands on" },
    he: { handsOff: "בלי ידיים", handsOn: "עם ידיים" },
  };

  // Which language the mic listens for, set by the switch in the info popup (voice-help.js)
  const LANG_KEY = "piano-guide-voice-lang";
  const RECOGNITION_LANG = { en: "en-US", he: "he-IL" };
  let lang = "en";
  try { lang = localStorage.getItem(LANG_KEY) === "he" ? "he" : "en"; } catch (_) {}
  const MESSAGES = {
    en: {
      off: "Voice commands off",
      blocked: "Microphone blocked: allow it in the browser settings",
      noMic: "No microphone found",
      noService: "Voice can't reach the browser's speech service",
    },
    he: {
      off: "פקודות קוליות כבויות",
      blocked: "המיקרופון חסום: יש לאשר אותו בהגדרות הדפדפן",
      noMic: "לא נמצא מיקרופון",
      noService: "אין חיבור לשירות זיהוי הדיבור של הדפדפן",
    },
  };

  // Returns what the pill shows: the icon of the new speed (1x, 0.5, 0.25), or its number if there is no icon
  function setSpeed(value) {
    if (value !== speed) setPlaybackSpeed(value);
    return `${value}×`;
  }

  // Commands return what the pill shows when it should differ from the heard word.
  // While training, "play", "again" and "from the start" go back to the start of the round. Said together
  // with a part ("play first again") the part has already started it, so they don't start it twice.
  let lastRoundAt = 0;
  const round = (fn) => {
    lastRoundAt = performance.now();
    fn();
    return partsLabel(lang);
  };
  // Also outside training: "תתחיל שוב", "נגן שוב", "מהתחלה מחדש" start from the beginning once, not twice
  const roundAgain = () => {
    if (performance.now() - lastRoundAt < 1500) return false; // no pill either
    if (training) return round(restartRound);
    lastRoundAt = performance.now();
    restart();
  };
  const COMMANDS = {
    play: () => (training ? roundAgain() : void (playing || play())),
    resume: () => { if (!playing) play(); },
    again: roundAgain,
    stop: () => { if (playing) pause(); },
    // In training, back and skip move between phrases
    back: () => (training ? round(() => stepPhrase(-1)) : seekTo(currentMs - JUMP_MS)),
    skip: () => (training ? round(() => stepPhrase(1)) : seekTo(currentMs + JUMP_MS)),
    restart: roundAgain,
    slow: () => setSpeed([...SPEED_STEPS].reverse().find((s) => s < speed) ?? Math.min(speed, SPEED_STEPS[0])),
    fast: () => setSpeed(SPEED_STEPS.find((s) => s > speed) ?? Math.max(speed, SPEED_STEPS[SPEED_STEPS.length - 1])),
    handsOff: () => { setHandsShown(false); return HANDS_LABEL[lang].handsOff; },
    handsOn: () => { setHandsShown(true); return HANDS_LABEL[lang].handsOn; },
    // Training only (turned on and off by its button, never by voice, so a stray word can't change mode)
    handLeft: () => training && (setTrainingHand("L"), TRAINING_LABEL[lang].L),
    handRight: () => training && (setTrainingHand("R"), TRAINING_LABEL[lang].R),
    handBoth: () => training && (setTrainingHand(""), TRAINING_LABEL[lang].both),
    next: () => training && round(() => stepPhrase(1)),
    previous: () => training && round(() => stepPhrase(-1)),
    part: (n) => training && round(() => playPart(n)),
    allParts: () => training && round(playAllParts),
  };
  const TRAINING_LABEL = {
    en: { L: "Left hand", R: "Right hand", both: "Both hands" },
    he: { L: "יד שמאל", R: "יד ימין", both: "שתי ידיים" },
  };
  // Icons (symbols in index.html, shared with the help popup); Back is fast-forward turned round
  const ICONS = { play: "play", stop: "pause", back: "ff", skip: "ff", restart: "prev" };

  function iconEl(name, mirrored) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", mirrored ? "icon mirrored" : "icon");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  }

  let recog = null;
  let enabled = true; // the user wants voice (the button turns this off and on)
  let running = false; // a recognition session is active
  let blocked = false; // mic refused or missing: stop retrying until the dot is tapped
  let serviceFails = 0; // speech service unreachable, in a row: retry less often, and show it on the button
  let restartTimer = 0;
  let firedPerResult = []; // per result index: the commands already acted on
  let lastCmd = "";
  let lastCmdAt = 0;
  let toastTimer = 0;
  let hadTap = false; // some browsers only allow the mic after the user has touched the page

  // ---- Sound-reactive blob on the voice button ----
  // While listening, the blob responds to the sound the mic hears like a drop of liquid: it follows
  // the loudness softly, swells a little, overshoots and wobbles back into shape (springs), rather
  // than snapping. Shape and edge from the reference ferrofluid pen. It needs a second mic stream
  // next to speech recognition, so it starts only once speech is running, and it gives the mic up
  // if speech ever reports it as busy.
  const blobEl = voiceBtn.querySelector(".mic-blob");
  const blobWrap = voiceBtn.querySelector(".mic-blob-wrap");
  const blobDisplacement = document.getElementById("micBlobDisplacement");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const BLOB = {
    sensitivity: 0.8, // how strongly loudness moves it (calm on purpose)
    restDepth: 0.22, // how lumpy the outline is when quiet: low = a round droplet
    maxDepth: 0.5, // lumpiness at full loudness
    maxScale: 1.1, // swelling at full loudness
    maxRipple: 6, // edge-filter displacement in px at full loudness
    maxSpeed: 2.2, // how much faster the outline flows at full loudness
    attack: 0.09, // seconds to follow a rise in loudness
    release: 0.5, // seconds to settle after it
    springHz: 2.2, // wobble rate of the swell and the lumps
    springDamping: 0.32, // below 1 overshoots: lower = wobblier
  };
  let meter = null; // { stream, ctx, analyser, data } while measuring
  let meterToken = 0; // a newer start/stop makes a pending start give up
  let meterGaveUp = false; // the mic could not be shared: keep the gentle idle motion only
  let meterFrame = 0;
  let meterLast = 0;
  const restBlob = () => ({ env: 0, scale: 1, scaleV: 0, depth: BLOB.restDepth, depthV: 0 });
  let blobState = restBlob();
  let blobAnims = [];

  async function startMeter() {
    if (meter || meterGaveUp || reducedMotion.matches || !navigator.mediaDevices?.getUserMedia) return;
    const token = ++meterToken;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true }, // ignore the app's own piano sound
      });
      if (token !== meterToken || !enabled || document.hidden) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const gain = ctx.createGain();
      gain.gain.value = BLOB.sensitivity;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.1;
      ctx.createMediaStreamSource(stream).connect(gain).connect(analyser); // not to the speakers
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      meter = { stream, ctx, analyser, data: new Uint8Array(analyser.fftSize) };
      blobAnims = [...blobEl.getAnimations(), ...blobWrap.getAnimations()];
      meterLast = performance.now();
      meterFrame = requestAnimationFrame(meterTick);
    } catch {
      meterGaveUp = true; // refused or unsupported: voice commands do not depend on it
    }
  }

  function stopMeter() {
    meterToken++;
    cancelAnimationFrame(meterFrame);
    if (meter) {
      meter.stream.getTracks().forEach((t) => t.stop());
      meter.ctx.close().catch(() => {});
      meter = null;
    }
    blobState = restBlob();
    applyBlob();
  }

  function applyBlob() {
    const b = blobState;
    blobEl.style.setProperty("--blob-depth", b.depth.toFixed(3));
    blobWrap.style.transform = Math.abs(b.scale - 1) > 0.001 ? `scale(${b.scale.toFixed(3)})` : "";
    blobDisplacement.setAttribute("scale", (1 + b.env * (BLOB.maxRipple - 1)).toFixed(2));
    const speed = 1 + b.env * (BLOB.maxSpeed - 1);
    for (const a of blobAnims) a.playbackRate = speed;
  }

  // One step of a damped spring pulling `x` (with velocity `v`) toward `target`.
  function spring(x, v, target, dt) {
    const w = 2 * Math.PI * BLOB.springHz;
    v += (w * w * (target - x) - 2 * BLOB.springDamping * w * v) * dt;
    return [x + v * dt, v];
  }

  function meterTick(now) {
    if (!meter) return;
    const dt = Math.min(0.1, Math.max(0, now - meterLast) / 1000);
    meterLast = now;
    const b = blobState;

    // Loudness (RMS), softly saturating towards 1
    meter.analyser.getByteTimeDomainData(meter.data);
    let sum = 0;
    for (let i = 0; i < meter.data.length; i++) {
      const a = (meter.data[i] - 128) / 128;
      sum += a * a;
    }
    const level = 1 - Math.exp(-Math.sqrt(sum / meter.data.length) * BLOB.sensitivity * 6);

    // Follow it: quicker up, slower down
    const tau = level > b.env ? BLOB.attack : BLOB.release;
    b.env += (level - b.env) * (1 - Math.exp(-dt / tau));

    // The swell and the lumps chase the loudness on springs, in small steps for stability
    const steps = Math.max(1, Math.ceil(dt / 0.008));
    for (let i = 0; i < steps; i++) {
      [b.scale, b.scaleV] = spring(b.scale, b.scaleV, 1 + b.env * (BLOB.maxScale - 1), dt / steps);
      [b.depth, b.depthV] = spring(b.depth, b.depthV, BLOB.restDepth + b.env * (BLOB.maxDepth - BLOB.restDepth), dt / steps);
    }
    b.depth = Math.max(0, b.depth);
    applyBlob();

    meterFrame = requestAnimationFrame(meterTick);
  }

  function showToast(text, ms = 1400) {
    toast.textContent = text;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), ms);
  }

  // A pill with the heard command floats up from three quarters down the screen and fades out.
  // `shown` is the heard word, or the new speed for slow/fast.
  function floatBubble(cmd, shown) {
    const bubble = document.createElement("div");
    bubble.className = `voice-bubble cmd-${cmd}`;
    bubble.dir = "auto";
    if (ICONS[cmd]) bubble.append(iconEl(ICONS[cmd], cmd === "back"));
    bubble.append(shown);
    bubble.addEventListener("animationend", () => bubble.remove(), { once: true });
    stageEl.append(bubble);
  }

  function setDot() {
    if (!enabled || blocked) stopMeter();
    // Stays green while voice is on. The browser ends and restarts listening sessions every few
    // seconds; following those would make the button flicker, so only a refused or missing mic shows.
    voiceBtn.classList.toggle("on", enabled);
    voiceBtn.classList.toggle("listening", enabled && !blocked && serviceFails === 0);
    voiceBtn.setAttribute("aria-pressed", String(enabled));
    voiceBtn.setAttribute("aria-label", !enabled ? "Voice commands off" : running ? "Voice commands on, listening" : "Voice commands on, waiting for the microphone");
  }

  // `final` is false while the recogniser is still hearing the sentence: then a last word that may still
  // become part of two-word command ("עוד" -> "עוד פעם", "שני" -> "שני ידיים") waits for the next word.
  function commandsIn(transcript, final = true) {
    const words = transcript
      .toLowerCase()
      .replace(/([a-z])['’](?=[a-z])/g, "$1") // "don't" -> "dont"
      .replace(/[\u0591-\u05C7]/g, "") // Hebrew vowel marks
      .replace(/[^a-z0-9\u05D0-\u05EA\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w && !FILLERS.has(w));
    const found = [];
    let skipTo = 0; // words before this one were part of a phrase
    words.forEach((w, i) => {
      if (i < skipTo || found.held) return;
      if (lang === "he" && words.length === 1 && (playing ? STOP_HE_ALONE : PLAY_HE_ALONE).has(w)) {
        if (final) found.push({ cmd: playing ? "stop" : "play", word: w });
        else found.held = true; // a sentence may follow
        return;
      }
      if (!final) {
        const rest = words.slice(i).join(" ");
        // A number after "part" is complete; alone, it may still become "two hands" or counting
        const number = lang === "en" && i === words.length - 1 && NUMBERS_EN.has(w);
        if (!PART_WORDS.has(words[i - 1]) && (WAIT_FOR_MORE.has(rest) || number || (training && WAIT_IN_TRAINING.has(rest)))) {
          found.held = true;
          return;
        }
      }
      const phrase = PHRASES.find((p) => p.words.every((x, k) => words[i + k] === x));
      if (phrase && !PART_WORDS.has(words[i - 1])) {
        if (phrase.cmd) found.push({ cmd: phrase.cmd, word: phrase.words.join(" "), early: phrase.early });
        skipTo = i + phrase.words.length;
        return;
      }
      // "go" is "play" unless it leads to another command ("go back", "go slower")
      if (w === "go") {
        if (i === words.length - 1) {
          if (final) found.push({ cmd: "play", word: w });
          else found.held = true;
        }
        return;
      }
      if (lang === "en" && NUMBERS[w] && !PART_WORDS.has(words[i - 1])) {
        const counting = NUMBERS[words[i - 1]] || NUMBERS[words[i + 1]];
        if (NUMBERS_EN.has(w) ? !counting : final && words.length === 1 && NUMBERS_EN_ONLY.has(w)) found.push({ cmd: "part", arg: NUMBERS[w], word: w });
        return;
      }
      // "חלק שני" / "הוסף עוד" can't become a two-word command: no need to wait
      if (!final && i === words.length - 1 && ((w === "עוד" && !MORE_WORDS.has(words[i - 1])) || (w === "שני" && !PART_WORDS.has(words[i - 1])))) {
        found.held = true;
        return;
      }
      const he = hebrewCmd(w);
      if (ORDINALS[w] && !(w === "שני" && HANDS_HE.has(words[i + 1]))) found.push({ cmd: "part", arg: ORDINALS[w], word: w });
      else if (NUMBERS[w] && PART_WORDS.has(words[i - 1])) found.push({ cmd: "part", arg: NUMBERS[w], word: w });
      else if (NUMBERS_ALONE.has(w)) found.push({ cmd: "part", arg: NUMBERS[w], word: w });
      else if (w === "שני" || (w === "שתי" && HANDS_HE.has(words[i + 1]))) found.push({ cmd: "handBoth", word: w });
      else if (w === "כל" && ALL_HE_NEXT.has(words[i + 1])) found.push({ cmd: "allParts", word: w });
      else if (w === "עוד" && (words[i + 1] === "פעם" || words[i + 1] === "הפעם")) found.push({ cmd: "again", word: w });
      else if (MORE_WORDS.has(w)) {
        if (found[found.length - 1]?.cmd !== "next") found.push({ cmd: "next", word: w });
      }
      else if (WORDS[w]) found.push({ cmd: WORDS[w], word: w });
      else if (he) found.push({ cmd: he, word: w });
      else if (HANDS_HE.has(w) && HANDS_HE_BEFORE[words[i - 1]]) found.push({ cmd: HANDS_HE_BEFORE[words[i - 1]], word: w });
      else if (HANDS_WORDS.has(w) && HANDS_NEXT[words[i + 1]]) found.push({ cmd: HANDS_NEXT[words[i + 1]], word: w });
      else if (HANDS_WORDS.has(w) && HANDS_BEFORE[words[i - 1]]) found.push({ cmd: HANDS_BEFORE[words[i - 1]], word: w });
      else if (w === "handsoff" || w === "handoff") found.push({ cmd: "handsOff", word: w });
      else if (w === "handson" || w === "hanson" || w === "handsome") found.push({ cmd: "handsOn", word: w });
    });
    // "חזור להתחלה" ("back to the start") is one command: restart
    const cmds = found.filter((c, i) => !(c.cmd === "back" && found[i + 1]?.cmd === "restart" && (found[i + 1].early = "back")));
    cmds.held = found.held;
    return cmds;
  }

  // Returns what happened, for the heard log: "ran", "repeat" (just done) or "ignored" (e.g. training only)
  function runCommand({ cmd, arg, word }) {
    // Interim and final results can repeat the same word; ignore an identical command right after.
    const now = performance.now();
    const key = arg ? `${cmd}${arg}` : cmd;
    if (key === lastCmd && now - lastCmdAt < 900) return "repeat";
    lastCmd = key;
    lastCmdAt = now;
    const label = COMMANDS[cmd](arg);
    if (label === false) return "ignored";
    floatBubble(cmd, label || word);
    return "ran";
  }

  // ---- Heard log ----
  // Every sentence the phone heard, its guesses, and the command it led to (or none), kept on this
  // phone only (localStorage). The info popup shows it, with Copy, to improve the word lists.
  const LOG_KEY = "piano-guide-voice-log";
  const LOG_MAX = 300; // oldest dropped first
  let heard = {}; // per result index of this session: { guesses, did, training } until it is final

  function noteHeard(i, result) {
    const h = (heard[i] ||= { did: [], training: !!training, state: appState() });
    h.guesses = Array.from(result, (alt) => alt.transcript.trim());
    return h;
  }

  function logHeard(i) {
    const h = heard[i];
    delete heard[i];
    if (!h?.guesses?.some(Boolean)) return;
    let log = [];
    try { log = JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch (_) {}
    const entry = { t: Date.now(), lang, training: h.training, state: h.state, guesses: h.guesses, did: h.did };
    if (!h.did.length) entry.maybe = closestCommand(h.guesses);
    log.push(entry);
    if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
    try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch (_) {}
    document.dispatchEvent(new CustomEvent("voicelogchange"));
  }

  // What the app was doing when the phrase began: "paused 0:12 · 1× · training parts 1-2 · left hand"
  function appState() {
    const sec = Math.max(0, Math.round(currentMs / 1000));
    const parts = [`${playing ? "playing" : "paused"} ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`, `${speed}×`];
    if (training) parts.push(`training ${partsLabel("en").toLowerCase()}`, { L: "left hand", R: "right hand" }[trainingHand] || "both hands");
    if (!handsShown) parts.push("hands hidden");
    return parts.join(" · ");
  }

  // For a phrase with no command: the command word nearest to one of its words (a letter or two off),
  // so the log says what it was probably meant to be. null if nothing is close.
  let vocab = null;
  function closestCommand(guesses) {
    if (!vocab) {
      vocab = new Map();
      for (const [w, cmd] of Object.entries(WORDS)) vocab.set(w, cmd);
      for (const [w, cmd] of Object.entries(HEBREW)) vocab.set(w, cmd);
      for (const [w, n] of Object.entries(ORDINALS)) vocab.set(w, `part ${n}`);
      for (const w of NUMBERS_ALONE) if (!/^\d$/.test(w)) vocab.set(w, `part ${NUMBERS[w]}`);
      for (const w of MORE_WORDS) vocab.set(w, "next");
      for (const w of [...HANDS_WORDS, ...HANDS_HE]) vocab.set(w, "hands off/on");
    }
    let best = null;
    for (const g of guesses) {
      for (const w of g.toLowerCase().replace(/[\u0591-\u05C7]/g, "").split(/[^a-z0-9\u05D0-\u05EA]+/)) {
        if (w.length < 3) continue;
        for (const [v, cmd] of vocab) {
          if (Math.abs(v.length - w.length) > 2) continue;
          const d = editDistance(w, v);
          if (d > Math.max(1, Math.round(Math.max(w.length, v.length) / 3))) continue;
          if (!best || d < best.d) best = { d, heard: w, like: v, cmd };
        }
      }
    }
    return best && { heard: best.heard, like: best.like, cmd: best.cmd };
  }

  function editDistance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }

  // A new session (or language) numbers its results from 0 again: log what the old one left unfinished
  function resetResults() {
    for (const i of Object.keys(heard)) logHeard(i);
    firedPerResult = [];
  }

  // A held last word ("עוד", "שני") acts after HOLD_MS if no next word comes, instead of waiting for the
  // final result (on iPhone that can take seconds after the voice stops).
  const HOLD_MS = 450;
  let holdTimer = 0;

  function fire(i, found, alt = 0) {
    const fired = (firedPerResult[i] ||= []);
    for (let k = 0; k < found.length; k++) {
      // Already acted on, unless more words turned it into another command ("start" -> "start over")
      if (k < fired.length && !(found[k].early && fired[k] === found[k].early)) continue;
      fired[k] = found[k].cmd;
      const result = runCommand(found[k]);
      heard[i]?.did.push({ cmd: found[k].cmd, arg: found[k].arg, word: found[k].word, alt, result });
    }
  }

  function onResult(e) {
    // Act on interim results too, so a command takes effect as soon as it is heard.
    clearTimeout(holdTimer);
    let held = null;
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const result = e.results[i];
      noteHeard(i, result);
      let found = [];
      let a = 0;
      for (; a < result.length; a++) {
        found = commandsIn(result[a].transcript, result.isFinal);
        if (found.held && !held) held = { i, transcript: result[a].transcript, alt: a };
        if (found.length || found.held) break;
      }
      fire(i, found, a);
      if (result.isFinal) logHeard(i);
    }
    if (held) holdTimer = setTimeout(() => fire(held.i, commandsIn(held.transcript, true), held.alt), HOLD_MS);
  }

  function create() {
    const r = new SpeechRecognition();
    r.lang = RECOGNITION_LANG[lang]; // the commands' language, whatever the phone's language
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 5; // more guesses to look through: helps most when the voice is soft

    // A session that was replaced (see refreshSession) is ignored from then on
    r.onstart = () => {
      if (r !== recog) return;
      running = true;
      startedAt = 0;
      sessions++;
      lastHeardAt = performance.now();
      resetResults();
      clearTimeout(holdTimer);
      setDot();
      startMeter();
    };
    r.onresult = (e) => {
      if (r !== recog) return;
      lastHeardAt = performance.now();
      if (serviceFails) {
        serviceFails = 0;
        setDot();
      }
      onResult(e);
    };
    r.onerror = (e) => {
      if (r !== recog) return;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        blocked = true;
        setDot();
        // Before any tap this is usually the browser wanting one: the first tap retries.
        if (hadTap) showToast(MESSAGES[lang].blocked, 3500);
      } else if (e.error === "audio-capture") {
        if (meter) {
          // The blob's mic stream may be what is in the way: give the mic back to speech and retry.
          stopMeter();
          meterGaveUp = true;
          return;
        }
        blocked = true;
        setDot();
        showToast(MESSAGES[lang].noMic, 3000);
      } else if (e.error === "network") {
        // The browser's speech service could not be reached: offline, or a browser without one.
        if (serviceFails === 0) showToast(MESSAGES[lang].noService, 3500);
        serviceFails++;
        setDot();
      } else if (e.error === "no-speech" && serviceFails) {
        serviceFails = 0; // the service answered: it works again
        setDot();
      }
      // "no-speech" and "aborted" are normal: onend restarts the session.
    };
    r.onend = () => {
      if (r !== recog) return;
      running = false;
      startedAt = 0;
      resetResults();
      setDot();
      // Browsers end a session after silence or a time limit; keep listening.
      // While the service is failing, wait longer each time: 2 s, 4 s, 8 s ... up to 30 s.
      const delay = serviceFails ? Math.min(30000, 1000 * 2 ** serviceFails) : 300;
      if (enabled && !blocked && !document.hidden) scheduleRestart(delay);
    };
    return r;
  }

  function scheduleRestart(delay) {
    clearTimeout(restartTimer);
    restartDueAt = performance.now() + delay;
    restartTimer = setTimeout(startListening, delay);
  }

  function startListening() {
    restartDueAt = 0;
    if (!enabled || blocked || running || document.hidden) return;
    recog = recog || create();
    recog.lang = RECOGNITION_LANG[lang];
    try {
      recog.start();
      startedAt = performance.now();
    } catch {
      scheduleRestart(500); // start() throws if the previous session has not fully ended yet
    }
  }

  // iOS sometimes leaves a session "listening" that no longer hears anything: no results and no end,
  // so the button stays green but commands do nothing (turning the button off and on fixed it).
  // This does the same by itself: a session that has heard nothing for STALE_MS is restarted, with
  // the mic level meter. While nobody speaks that is a sub-second restart every half minute or so.
  const STALE_MS = 25000;
  let lastHeardAt = 0;
  let sessions = 0; // listening sessions started so far
  // Two more ways the phone can leave voice dead, mostly after the app was in the background:
  // start() never answers (no start, no error, no end), or a session ends without the next one being
  // started. Both are caught here and voice starts again from scratch.
  const START_TIMEOUT_MS = 4000;
  let startedAt = 0; // start() was called and has not answered yet
  let restartDueAt = 0; // when the next session is due to start
  setInterval(() => {
    if (!enabled || blocked || document.hidden) return;
    const now = performance.now();
    if (running) {
      if (now - lastHeardAt > STALE_MS) refreshSession();
    } else if (startedAt && now - startedAt > START_TIMEOUT_MS) {
      freshStart(true);
    } else if (!startedAt && !restartDueAt) {
      freshStart(true); // nothing running and nothing on the way
    } else if (restartDueAt && now - restartDueAt > START_TIMEOUT_MS) {
      freshStart(true); // the timer for the next session never ran
    }
  }, 2000);

  function refreshSession() {
    lastHeardAt = performance.now();
    stopMeter();
    const old = recog;
    const before = sessions;
    try {
      old.abort(); // its end handler starts the next session
    } catch {}
    // A session too stuck to even end is dropped, and a new one started in its place
    setTimeout(() => {
      if (recog !== old || sessions !== before || !running) return; // it ended and started again
      recog = null;
      running = false;
      startListening();
    }, 1500);
  }

  function stopListening() {
    clearTimeout(restartTimer);
    if (recog && running) recog.abort();
  }

  // The button turns voice off. Tapped while off, or while the mic is refused, it turns it on (and retries).
  voiceBtn.addEventListener("click", () => {
    if (enabled && !blocked && serviceFails === 0) {
      enabled = false;
      stopListening();
      setDot();
      showToast(MESSAGES[lang].off, 1600);
    } else {
      enabled = true;
      blocked = false;
      serviceFails = 0;
      setDot();
      startListening();
    }
  });

  // The first touch anywhere retries a mic that the browser held back until the user interacted.
  // (A first touch on the voice button is left to its own click handler.)
  document.addEventListener("pointerdown", (e) => {
    if (hadTap || voiceBtn.contains(e.target)) {
      hadTap = true;
      return;
    }
    hadTap = true;
    if (enabled && blocked && !running) {
      blocked = false;
      startListening();
    }
  }, { capture: true });

  // A backgrounded app cannot listen; pick up again when it comes back. The phone may freeze the app
  // before the old session reports that it ended, which left the button green but deaf, so coming
  // back always starts a fresh session (the old one, if it ever answers, is ignored).
  let freshAt = 0;
  function freshStart(force = false) {
    if (!enabled || document.hidden) return;
    const now = performance.now();
    if (!force && now - freshAt < 1500) return; // the same return can fire several events
    freshAt = now;
    const old = recog;
    recog = null;
    running = false;
    startedAt = 0;
    resetResults();
    lastHeardAt = now;
    try {
      old?.abort(); // let go of the mic, so the new session can have it
    } catch {}
    stopMeter();
    setDot();
    scheduleRestart(400);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopListening();
      stopMeter();
    } else {
      freshStart();
    }
  });
  // Also when the browser restores the page from its back/forward cache, and when the app gets the focus
  // back after being away (an iPhone home-screen app does not always report that it was hidden)
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) freshStart();
  });
  let awayAt = 0;
  window.addEventListener("blur", () => {
    awayAt = performance.now();
  });
  window.addEventListener("focus", () => {
    if (awayAt && performance.now() - awayAt > 1500) freshStart();
    awayAt = 0;
  });

  // The language switch: listen in the new language from now on (the session restarts by itself)
  document.addEventListener("voicelangchange", (e) => {
    resetResults();
    lang = e.detail;
    if (recog && running) recog.abort();
  });

  setDot();
  startListening();
})();
