// ---- Song picker ----
// A dropdown that always opens straight under its button (a native <select> opens wherever the
// system puts it: over the box on a Mac, a wheel or dialog on phones).
// The hidden <select id="songSelect"> stays the source of truth: script.js fills it, reads it and
// listens for its "change" event as before. This file only mirrors it and sets it.
// Loaded after script.js.
(() => {
  const select = document.getElementById("songSelect");
  const trigger = document.getElementById("songTrigger");
  const label = trigger.querySelector(".song-label");
  const list = document.getElementById("songList");
  let open = false;
  let active = -1; // keyboard-highlighted option while open

  const options = () => [...list.children];

  function syncLabel() {
    const opt = select.options[select.selectedIndex];
    label.textContent = opt ? opt.text : "";
    trigger.setAttribute("aria-label", `Song: ${label.textContent}`);
    trigger.disabled = select.disabled;
    options().forEach((li) => li.setAttribute("aria-selected", String(li.dataset.value === select.value)));
  }

  function rebuild() {
    list.replaceChildren(
      ...[...select.options].map((o, i) => {
        const li = document.createElement("li");
        li.id = `songOption${i}`;
        li.className = "song-option";
        li.setAttribute("role", "option");
        li.dataset.value = o.value;
        li.textContent = o.text;
        return li;
      })
    );
    syncLabel();
  }

  // script.js sets select.value directly (no event), so follow those sets too.
  const valueProp = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  Object.defineProperty(select, "value", {
    get() {
      return valueProp.get.call(this);
    },
    set(v) {
      valueProp.set.call(this, v);
      syncLabel();
    },
  });
  // Songs added or removed, and the dropdown turned on or off
  new MutationObserver(rebuild).observe(select, { childList: true });
  new MutationObserver(syncLabel).observe(select, { attributes: true, attributeFilter: ["disabled"] });

  function setActive(i) {
    const items = options();
    if (!items.length) return;
    active = Math.max(0, Math.min(items.length - 1, i));
    items.forEach((li, k) => li.classList.toggle("active", k === active));
    list.setAttribute("aria-activedescendant", items[active].id);
    items[active].scrollIntoView({ block: "nearest" });
  }

  function openList() {
    if (open || select.disabled) return;
    if (list.children.length !== select.options.length) rebuild(); // songs added a moment ago
    open = true;
    list.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    setActive(Math.max(0, select.selectedIndex));
    list.focus({ preventScroll: true });
  }

  function closeList(refocus) {
    if (!open) return;
    open = false;
    list.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    options().forEach((li) => li.classList.remove("active"));
    if (refocus) trigger.focus({ preventScroll: true });
  }

  function choose(i, byKeyboard) {
    const li = options()[i];
    closeList(byKeyboard);
    if (!byKeyboard) trigger.blur(); // so Space plays/pauses afterwards, as before
    if (!li || li.dataset.value === select.value) return;
    select.value = li.dataset.value;
    select.dispatchEvent(new Event("change"));
  }

  trigger.addEventListener("click", () => (open ? closeList(true) : openList()));

  trigger.addEventListener("keydown", (e) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation(); // keep Space from also playing/pausing
      openList();
    }
  });

  list.addEventListener("keydown", (e) => {
    const last = options().length - 1;
    const moves = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: last, PageDown: active + 5, PageUp: active - 5 };
    if (e.key in moves) setActive(moves[e.key]);
    else if (e.key === "Enter" || e.key === " ") choose(active, true);
    else if (e.key === "Escape") closeList(true);
    else if (e.key === "Tab") closeList(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
    e.stopPropagation(); // the app's own keys (Space, R, M) stay out of the open list
  });

  list.addEventListener("click", (e) => {
    const li = e.target.closest(".song-option");
    if (li) choose(options().indexOf(li), false);
  });

  // Close when tapping anywhere else, or when focus leaves the picker
  document.addEventListener("pointerdown", (e) => {
    if (open && !trigger.contains(e.target) && !list.contains(e.target)) closeList(false);
  }, { capture: true });
  list.addEventListener("focusout", (e) => {
    if (open && !list.contains(e.relatedTarget) && e.relatedTarget !== trigger) closeList(false);
  });
  // Close on rotation or a window resize, but not when a phone's browser bar slides in or out
  let lastWidth = window.innerWidth;
  window.addEventListener("resize", () => {
    if (window.innerWidth !== lastWidth) closeList(false);
    lastWidth = window.innerWidth;
  });

  rebuild();
})();
