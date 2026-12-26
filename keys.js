"use strict";
// The CAN keypad: 15 buttons the ECU can use, what the owner calls them, and which ones are on the gauge's own keypad pages (up to 4 pages of 4).
// Names, types and spots are kept on the gauge. Each car on this phone has a copy, so they follow the car.
// A button has to be held for 0.6 seconds, here and on the gauge, so a stray touch does nothing.

const Keys = (() => {
  const N = 15, LOG = 16, HOLD_MS = 600, MAX = 10, PER = 4, PADS = 4;   // same limits as Keypad_Cfg.h
  const SPOTS = ["Top left", "Top right", "Bottom left", "Bottom right"];
  const blank = () => ({ n: Array(N).fill(""), t: Array(N).fill(0), s: Array(PER * PADS).fill(0) });      // names, types (0 press, 1 on/off), spots (0 empty, 1-15, 16 log)
  const older = () => { const k = blank(); k.n.splice(0, 3, "Boost +", "Boost -", "Rot idle"); k.t[2] = 1; k.s.splice(0, 4, 2, 1, 3, LOG); return k; };   // gauge versions with fixed buttons
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const clean = s => String(s || "").replace(/−/g, "-").replace(/[^A-Za-z0-9 +\-.\/:%*!?]/g, "").trim().slice(0, MAX).trim();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const copy = k => JSON.parse(JSON.stringify(k));
  let kp = blank(), edit = false, pad = 0;         // pad = which keypad page the face in the Gauges tab shows

  const supported = () => !!(gaugeInfo && gaugeInfo.kp >= 2);
  const isHeld = b => !!((gaugeStatus.held >> (b - 1)) & 1);
  const ask = async c => { const r = await cmd(c); if (!r.ok) throw new Error(r.err || "the gauge refused"); return r; };

  // ---------- on the gauge ----------
  async function read() { kp = (await ask({ cmd: "kpget" })).kp; }
  async function load() {                          // on connecting
    if (supported()) await read(); else kp = older();
    build();
  }
  // Put a whole set of buttons on the gauge (switching car). Nothing saved for that car = all blank.
  async function push(k) {
    if (!supported()) return;
    const want = { ...blank(), ...(k || {}) }; want.n = want.n.map(clean); want.s = blank().s.map((_, i) => want.s[i] || 0);
    for (let i = 0; i < 2 && !same(kp, want); i++) {
      await ask({ cmd: "kpset", clear: 1 });
      for (let b = 0; b < N; b++) if (want.n[b] || want.t[b]) await ask({ cmd: "kpset", b: b + 1, type: want.t[b], name: want.n[b] });
      if (want.s.some(v => v)) await ask({ cmd: "kpset", slots: want.s });
      await read();
    }
    build();
    if (!same(kp, want)) throw new Error("the keypad buttons did not save");
  }
  async function change(c, check) {                // one change, then read back what the gauge really has
    try { await ask(c); await read(); if (!check()) throw new Error("the gauge kept its own value"); Cars.saveKeys(copy(kp)); build(); return ""; }
    catch (e) { build(); return "Not saved: " + e.message + "."; }
  }
  // Names typed into an older version of the app were only on this phone. Move them to the gauge once, if it has none.
  async function moveOld() {
    let l = null; try { l = JSON.parse(localStorage.getItem("keyLabels") || "null"); } catch {}
    if (!l || !supported()) return;
    const k = blank(), was = { 1: ["Boost +"], 2: ["Boost −", "Boost -"], 3: ["Rot idle"] };
    for (let b = 1; b <= N; b++) if (l[b] && l[b] !== `Button ${b}` && !(was[b] || []).includes(l[b])) k.n[b - 1] = clean(l[b]);
    if (k.n.some(x => x) && same(kp, blank())) { await push(k); Cars.saveKeys(copy(kp)); }
    localStorage.removeItem("keyLabels");
  }

  // ---------- pressing ----------
  const vibrate = () => { if (navigator.vibrate) navigator.vibrate(60); };         // only once the gauge has taken it
  async function press(b) {
    try { await ask(isHeld(b) ? { cmd: "hold", btn: b, on: 0 } : kp.t[b - 1] ? { cmd: "hold", btn: b, on: 1 } : { cmd: "key", btn: b }); vibrate(); }
    catch (e) { say(e.message); }
  }
  const logOk = () => !!(gaugeStatus.log & 1);
  // Pages with something on them, in order: the same rule as the gauge
  const pads = () => { const l = []; for (let p = 0; p < PADS; p++) if (kp.s.slice(p * PER, p * PER + PER).some(v => v)) l.push(p); return l.length ? l : [0]; };
  const padNo = () => Math.min(pad, pads().length - 1);
  const at = i => kp.s[pads()[padNo()] * PER + i];
  function turn(d) { const to = padNo() + d; if (to < 0 || to >= pads().length) return false; pad = to; return true; }      // false = no page that way
  const enter = d => { pad = d > 0 ? 0 : pads().length - 1; };         // coming from the screen before or after
  const spotReady = i => at(i) === LOG ? logOk() : at(i) > 0;
  async function pressSpot(i) {                    // a spot on the keypad face in the Gauges tab
    if (at(i) !== LOG) return press(at(i));
    try { await ask({ cmd: "log", on: gaugeStatus.log & 2 ? 0 : 1 }); vibrate(); } catch (e) { say(e.message); }
  }
  // What the keypad face draws for each spot
  const title = () => pads().length > 1 ? `KEYPAD ${padNo() + 1}/${pads().length}` : "KEYPAD";
  const spots = () => SPOTS.map((_, i) => at(i)).map(b => !b ? null : b === LOG ? { name: "LOG", kind: "log", on: logOk() && !!(gaugeStatus.log & 2), off: !logOk() }
    : { name: kp.n[b - 1] || "BTN " + b, kind: kp.t[b - 1] ? "onoff" : "press", on: isHeld(b) });

  // ---------- the Keypad tab ----------
  function holdToPress(el, fire) {
    let timer = 0, x = 0, y = 0, slide = false;
    // Android vibrates by itself after about half a second, which feels like the press is done. Stopping the touch here stops
    // that, but also normal scrolling, so a finger that slides off scrolls the page below.
    el.addEventListener("touchstart", e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    const stop = () => { clearTimeout(timer); timer = 0; el.classList.remove("holding"); };
    const start = () => { stop(); el.classList.add("holding"); timer = setTimeout(() => { stop(); el.classList.add("fired"); setTimeout(() => el.classList.remove("fired"), 250); fire(); }, HOLD_MS); };
    el.onpointerdown = e => { if (!e.isPrimary || e.button) return; x = e.clientX; y = e.clientY; slide = false; start(); };
    el.onpointermove = e => {
      if (!e.isPrimary) return;
      if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 14) { stop(); slide = e.pointerType === "touch"; }
      if (slide) { window.scrollBy(0, y - e.clientY); y = e.clientY; }
    };
    el.onpointerup = el.onpointerleave = el.onpointercancel = el.onblur = stop;
    el.onkeydown = e => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) start(); };
    el.onkeyup = stop;
  }
  function build() {
    const box = $("keypad"); if (!box) return;
    if (!supported()) edit = false;
    $("kpEdit").textContent = edit ? "Done" : "Edit buttons";
    box.classList.toggle("editing", edit);
    box.innerHTML = kp.n.map((n, i) => `<button class="key" type="button" data-b="${i + 1}"><b>${esc(n) || i + 1}</b><small>${n ? "Button " + (i + 1) : ""}${kp.t[i] ? (n ? ", " : "") + "on/off" : ""}</small></button>`).join("");
    box.querySelectorAll(".key").forEach(k => { const b = +k.dataset.b; if (edit) k.onclick = () => editButton(b); else holdToPress(k, () => press(b)); });
    $("kpHelp").textContent = edit ? "Tap a button to name it. Use the same button number in your ECU software." : "Hold a button until it vibrates. That means it is pressed.";
    $("kpSpots").hidden = !edit;
    if (edit) {
      const last = kp.s.reduce((m, v, i) => v ? Math.floor(i / PER) : m, -1), show = Math.min(PADS, last + 2);       // pages in use and one empty one to fill
      $("kpSpots").innerHTML = `<h2>On the gauge</h2><p class="lead">Swipe up on the gauge to open its keypad. There is room for 4 pages of 4 buttons. Use the last page here and the next one appears. Empty pages are not shown on the gauge.</p>` +
        Array.from({ length: show }, (_, p) => `<h3>Page ${p + 1}</h3><div class="grid">` + SPOTS.map((t, i) => sel("kpS" + (p * PER + i), t, [[0, "Empty"], ...kp.n.map((n, k) => [k + 1, n ? `${esc(n)} (${k + 1})` : "Button " + (k + 1)]), [LOG, "Log"]])).join("") + `</div>`).join("") + `<p id="kpMsg" role="status"></p>`;
      Array.from({ length: show * PER }).forEach((_, i) => { const e = $("kpS" + i); e.value = kp.s[i]; e.onchange = async () => {
        const s = kp.s.slice(); s[i] = +e.value;
        const bad = await change({ cmd: "kpset", slots: s }, () => same(kp.s, s));
        if ($("kpMsg")) $("kpMsg").textContent = bad || "Saved to the gauge."; }; });
    }
    refresh();
  }
  const editButton = b => Cars.modal((box, close) => {
    const n = kp.n[b - 1], t = kp.t[b - 1];
    box.innerHTML = `<h3>Button ${b}</h3><label for="kbN">Name <span id="kbC"></span></label><input id="kbN" maxlength="${MAX}" autocomplete="off" value="${esc(n)}">
      <label class="ck2 big"><input type="radio" name="kbT" value="0" ${t ? "" : "checked"}> Press: one short press each time</label>
      <label class="ck2 big"><input type="radio" name="kbT" value="1" ${t ? "checked" : ""}> On/off: stays on until you press it again</label>
      <p class="err" id="kbE" role="alert"></p>
      <div class="actions"><button class="btn ghost" id="kbNo" type="button">Cancel</button><button class="btn" id="kbOk" type="button">Save</button></div>`;
    const i = box.querySelector("#kbN"), count = () => { box.querySelector("#kbC").textContent = `${i.value.length} of ${MAX}`; };
    i.oninput = count; count();
    box.querySelector("#kbNo").onclick = () => close(false);
    box.querySelector("#kbOk").onclick = async e => {
      const name = clean(i.value), type = +box.querySelector("[name=kbT]:checked").value;
      e.target.disabled = true;
      const bad = await change({ cmd: "kpset", b, type, name }, () => kp.n[b - 1] === name && kp.t[b - 1] === type);
      if (bad) { e.target.disabled = false; box.querySelector("#kbE").textContent = bad; } else close(true);
    };
  });
  function refresh() {                             // 10 times a second
    document.querySelectorAll("#keypad .key").forEach(k => k.classList.toggle("held", isHeld(+k.dataset.b)));
    const tb = channelValue(findKey(0x372, "Target boost")), t = `Target boost ${tb ? tb.join(" ") : "--"}`;
    if ($("kpChip").textContent !== t) $("kpChip").textContent = t;
  }
  function start() {
    const c = Cars.active(); if (c && c.keys) kp = copy(c.keys);
    $("kpEdit").onclick = () => { if (!supported()) { say("Update the gauge to name the buttons."); return; } edit = !edit; build(); };
    // A long hold must not open the phone's own menu
    document.addEventListener("contextmenu", e => { if (e.target.closest && e.target.closest("#keypad,canvas")) e.preventDefault(); });
    build();
  }

  return { supported, load, push, moveOld, spots, title, turn, enter, spotReady, pressSpot, refresh, start, stopEdit: () => { if (edit) { edit = false; build(); } }, get now() { return copy(kp); }, HOLD_MS };
})();
