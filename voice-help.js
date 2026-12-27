// ---- Voice commands help ----
// The info button in the header opens a popup listing the voice commands, with a switch for their language.
// It closes with its close button, a tap outside it, or Escape.
(() => {
  const btn = document.getElementById("helpBtn");
  const dialog = document.getElementById("helpDialog");
  const closeBtn = document.getElementById("helpClose");

  btn.addEventListener("click", () => dialog.showModal());
  closeBtn.addEventListener("click", () => dialog.close());

  // A tap on the dark area around the panel (the dialog itself, not its contents) closes it
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });

  // Keep the app's keys (Space plays, R restarts, M mutes) out of the open popup
  dialog.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation();
  });

  // Back to the info button when it closes, so keyboard users are where they were
  dialog.addEventListener("close", () => btn.focus({ preventScroll: true }));

  // English | עברית: which language the mic listens for (voice.js follows the "voicelangchange"
  // event), and which commands the popup lists. Remembered between visits.
  const LANG_KEY = "piano-guide-voice-lang";
  const TITLES = { en: "Voice commands", he: "פקודות קוליות" };
  const titleText = document.getElementById("helpTitleText");
  const switchBtns = dialog.querySelectorAll(".lang-switch button");
  const lists = dialog.querySelectorAll(".help-list");

  function showLang(lang) {
    switchBtns.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.lang === lang)));
    lists.forEach((l) => (l.hidden = l.dataset.lang !== lang));
    titleText.textContent = TITLES[lang];
    titleText.lang = lang;
  }

  let lang = "en";
  try { lang = localStorage.getItem(LANG_KEY) === "he" ? "he" : "en"; } catch (_) {}
  showLang(lang);

  switchBtns.forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.lang === lang) return;
      lang = b.dataset.lang;
      try { localStorage.setItem(LANG_KEY, lang); } catch (_) {}
      showLang(lang);
      document.dispatchEvent(new CustomEvent("voicelangchange", { detail: lang }));
    })
  );

  // ---- Heard log (kept by voice.js): newest first, with Copy and Clear ----
  const LOG_KEY = "piano-guide-voice-log";
  const logEl = document.getElementById("voiceLog");
  const listEl = document.getElementById("voiceLogList");
  const countEl = document.getElementById("voiceLogCount");
  const missOnly = document.getElementById("voiceLogMissOnly");
  const copyBtn = document.getElementById("voiceLogCopy");
  const clearBtn = document.getElementById("voiceLogClear");

  function readLog() {
    try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch (_) { return []; }
  }

  // "ok": a command acted; "ignored": a command word, but it did nothing (training only, or a repeat);
  // "miss": no command word in any guess
  const status = (e) => (e.did.some((d) => d.result === "ran") ? "ok" : e.did.length ? "ignored" : "miss");
  const cmdText = (d) => `${d.cmd}${d.arg ? ` ${d.arg}` : ""}`;
  const iso = (w) => `\u2068${w}\u2069`; // keeps a Hebrew word from flipping the line around it
  const pad = (n) => String(n).padStart(2, "0");
  function when(t, full) {
    const d = new Date(t);
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return full || day !== when.today ? `${day} ${time}` : time;
  }
  // Why a command word did nothing
  const TRAINING_ONLY = new Set(["handLeft", "handRight", "handBoth", "next", "previous", "part", "allParts"]);
  const why = (d, e) => (d.result === "repeat" ? "repeat" : TRAINING_ONLY.has(d.cmd) && !e.training ? "training only" : "not now");
  const didText = (e) =>
    e.did.map((d) => (d.result === "ran" ? cmdText(d) : `${cmdText(d)} (${why(d, e)})`) + ` ← “${iso(d.word)}”${d.alt ? ` (guess ${d.alt + 1})` : ""}`).join(", ");

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function renderLog() {
    const log = readLog();
    const misses = log.filter((e) => status(e) !== "ok").length;
    countEl.textContent = log.length ? `(${log.length}, ${misses} not working)` : "(empty)";
    if (!logEl.open) return;
    const d = new Date();
    when.today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    listEl.replaceChildren();
    for (const e of log.slice().reverse()) {
      const s = status(e);
      if (missOnly.checked && s === "ok") continue;
      const li = el("li", `voice-log-item ${s}`);
      const head = el("div", "voice-log-head");
      head.append(
        el("span", "voice-log-mark", { ok: "✓", ignored: "–", miss: "✗" }[s]),
        el("span", "voice-log-time", when(e.t)),
        el("span", "voice-log-tag", e.lang === "he" ? "HE" : "EN"),
      );
      if (e.training) head.append(el("span", "voice-log-tag", "training"));

      const heardEl = el("div", "voice-log-heard", e.guesses[0] || "");
      heardEl.dir = "auto";
      const did = el("div", "voice-log-did", s === "miss" ? `not recognized${maybeText(e)}` : didText(e));
      did.dir = "auto";
      li.append(head, heardEl, did);
      if (e.state) li.append(el("div", "voice-log-state", `when: ${e.state}`));
      const others = e.guesses.slice(1).filter(Boolean);
      if (others.length) {
        const o = el("div", "voice-log-alts", `also: ${others.join(" · ")}`);
        o.dir = "auto";
        li.append(o);
      }
      listEl.append(li);
    }
    if (!listEl.children.length) listEl.append(el("li", "voice-log-empty", log.length ? "Everything worked." : "Nothing heard yet."));
  }

  // "maybe stop (“stob” ≈ “stop”)": the app's guess at what an unrecognized phrase meant
  const maybeText = (e) => (e.maybe ? `, maybe ${e.maybe.cmd} (“${iso(e.maybe.heard)}” ≈ “${iso(e.maybe.like)}”)` : "");

  function logAsText() {
    const log = readLog();
    const lines = log.map((e) => {
      const s = status(e);
      return [
        when(e.t, true),
        e.lang,
        e.state || (e.training ? "training" : "play"),
        s === "ok" ? `OK ${didText(e)}` : s === "ignored" ? `IGNORED ${didText(e)}` : `NOT RECOGNIZED${maybeText(e)}`,
        `heard: ${e.guesses.filter(Boolean).join(" / ")}`,
      ].join(" | ");
    });
    return `Piano Guide voice log: ${log.length} entries, oldest first\n${lines.join("\n")}\n`;
  }

  logEl.addEventListener("toggle", renderLog);
  missOnly.addEventListener("change", renderLog);
  dialog.addEventListener("close", () => (logEl.open = false));
  btn.addEventListener("click", renderLog);
  document.addEventListener("voicelogchange", () => dialog.open && renderLog());

  function flash(b, text) {
    const old = b.dataset.label || (b.dataset.label = b.textContent);
    b.textContent = text;
    clearTimeout(b._t);
    b._t = setTimeout(() => (b.textContent = old), 1800);
  }

  copyBtn.addEventListener("click", async () => {
    const text = logAsText();
    try {
      await navigator.clipboard.writeText(text);
      flash(copyBtn, "Copied");
    } catch (_) {
      // No clipboard access: the phone's share sheet, if there is one
      try {
        await navigator.share({ text });
      } catch (_) {
        flash(copyBtn, "Can't copy");
      }
    }
  });

  // Clear asks once more on the button itself (a browser confirm box would get in the way)
  let clearArmed = 0;
  clearBtn.addEventListener("click", () => {
    if (performance.now() - clearArmed > 1800) {
      clearArmed = performance.now();
      flash(clearBtn, "Tap again");
      return;
    }
    clearArmed = 0;
    try { localStorage.removeItem(LOG_KEY); } catch (_) {}
    flash(clearBtn, "Cleared");
    renderLog();
  });
})();
