"use strict";
// BPD Gauge app: Bluetooth link to the gauge (Web Bluetooth, Chrome on Android / Windows)

const SVC  = "b9d00001-6a1e-4c2a-9e3d-6b5a8f0c1d01";
const RX   = "b9d00002-6a1e-4c2a-9e3d-6b5a8f0c1d01";   // commands to the gauge
const TX   = "b9d00003-6a1e-4c2a-9e3d-6b5a8f0c1d01";   // replies from the gauge
const LIVE = "b9d00004-6a1e-4c2a-9e3d-6b5a8f0c1d01";   // live data
const $ = id => document.getElementById(id);
const enc = new TextEncoder(), dec = new TextDecoder();

// ---------------- Fit the phone ----------------
// Chrome's "Desktop site" mode ignores our phone layout and lays the page out about 980 px wide, so everything comes
// out tiny. A web page can't switch that mode off, so when a touch screen is given a page much wider than the screen
// itself, the whole app is enlarged to match. Everywhere else fitZoom stays 1 and nothing changes.
let fitZoom = 1;
function fitScreen() {
  const root = document.documentElement;
  const touch = navigator.maxTouchPoints > 0 && (matchMedia("(pointer: coarse)").matches || Math.min(screen.width, screen.height) < 600);
  if (!("currentCSSZoom" in root) || !touch) return;
  root.style.zoom = "";                           // measure the page as Chrome gave it to us
  const wide = root.clientWidth, sw = Math.min(screen.width, screen.height), sh = Math.max(screen.width, screen.height);
  const real = matchMedia("(orientation: portrait)").matches ? sw : sh;
  const r = real > 0 ? wide / real : 1;
  fitZoom = r > 1.2 ? Math.min(r, 4) : 1;
  if (fitZoom !== 1) root.style.zoom = fitZoom;
  root.style.setProperty("--fit", fitZoom);       // for the few styles that use the screen height (vh)
}
fitScreen();
let fitTimer = 0;
window.addEventListener("resize", () => {          // added first, so it runs before the gauges re-measure themselves
  fitScreen();
  clearTimeout(fitTimer);                          // while rotating, the screen size can arrive late: check again once it settles
  fitTimer = setTimeout(() => { fitScreen(); layoutFaces(); }, 300);
});

let dev = null, rxC = null, connected = false, userDisconnect = false, retryMs = 2000;
let S = null;                                   // gauge settings (the saved copy from this device while not connected)
let gaugeInfo = null;
const frames = {};                              // latest CAN data by ID: {data, t}
const gaugeStatus = { kmh: null, gear: null, held: 0, sim: 0, warn: 0, dyno: 0, log: 0, t: 0 };
let diagWarns = [];
const gpsStatus = { fix: 0, sats: 0, lat: 0, lon: 0, kmh: 0, course: 0, lap: 0, cur: 0, last: 0, best: 0, delta: null, sector: 0, progress: 0, gates: 0, t: 0 };                             // active warnings from the gauge (Live tab and gauge screen)

// ---------------- Command channel ----------------
let lineBuf = "", waiters = [], chain = Promise.resolve();

function logConsole(dir, text) {
  const c = $("console");
  c.textContent = (c.textContent + `${dir} ${text}\n`).slice(-6000);
  c.scrollTop = c.scrollHeight;
}

function onTx(e) {
  lineBuf += dec.decode(e.target.value);
  let i;
  while ((i = lineBuf.indexOf("\n")) >= 0) {
    const line = lineBuf.slice(0, i).trim();
    lineBuf = lineBuf.slice(i + 1);
    if (!line) continue;
    logConsole("◀", line);
    let r; try { r = JSON.parse(line); } catch { r = { ok: false, err: "bad reply" }; }
    // Replies carry the id of the command they answer. With two apps connected (e.g. a phone and
    // the head unit) both hear every reply, so anything that isn't ours is ignored.
    let w;
    if (r && r.id !== undefined) { const i = waiters.findIndex(x => x.id === r.id); if (i < 0) continue; w = waiters.splice(i, 1)[0]; delete r.id; }
    else w = waiters.shift();                     // older gauge firmware without ids
    if (w) { clearTimeout(w.timer); w.resolve(r); }
  }
}

async function writeText(text) {
  const bytes = enc.encode(text + "\n");
  for (let i = 0; i < bytes.length; i += 180) await rxC.writeValueWithResponse(bytes.slice(i, i + 180));
}

// Send one command and wait for its reply (commands are queued one at a time).
// The two waits are separate: writeMs for getting it to the gauge (long while Android is asking for the PIN),
// then REPLY_WAIT for the answer.
const REPLY_WAIT = 6000, WRITE_WAIT = 10000;
function cmd(obj, { linkUp = false, writeMs = WRITE_WAIT } = {}) {
  const link = linkNo;                           // a command never carries over to a later connection
  const p = chain.then(() => new Promise((resolve, reject) => {
    if (link !== linkNo || !rxC || !(connected || linkUp)) return reject(new Error("not connected"));
    const id = Math.floor(Math.random() * 1e9) + 1;
    const text = typeof obj === "string" ? obj : JSON.stringify({ ...obj, id });
    const w = { resolve, reject, timer: 0, id: typeof obj === "string" ? undefined : id };
    const fail = err => { clearTimeout(w.timer); waiters = waiters.filter(x => x !== w); reject(err); };
    w.timer = setTimeout(() => fail(new Error("the gauge is not accepting commands")), writeMs);
    waiters.push(w);
    logConsole("▶", text);
    writeText(text).then(() => {
      if (!waiters.includes(w)) return;          // already answered, or the link dropped
      clearTimeout(w.timer);
      w.timer = setTimeout(() => fail(new Error("no reply")), REPLY_WAIT);
    }, fail);
  }));
  chain = p.catch(() => {});
  return p;
}

// ---------------- Live data ----------------
function onLive(e) {
  const v = e.target.value, n = v.byteLength, now = performance.now();
  const type = v.getUint8(0);
  if (type === 0x01) {
    for (let o = 2; o + 11 <= n; o += 11) {
      const id = v.getUint16(o, true);
      const data = new Uint8Array(v.buffer, v.byteOffset + o + 3, 8).slice();
      frames[id] = { data, t: now };
    }
  } else if (type === 0x02 && n >= 10) {
    const s10 = v.getUint16(2, true), g = v.getInt8(4);
    gaugeStatus.kmh = s10 === 0xFFFF ? null : s10 / 10;
    gaugeStatus.gear = g === 0x7F ? null : g;
    gaugeStatus.warn = n >= 13 ? v.getUint16(11, true) : 0;
    gaugeStatus.t = now;
    gaugeStatus.held = v.getUint16(8, true);
    gaugeStatus.sim = n >= 11 ? v.getUint8(10) : 0;
    gaugeStatus.dyno = n >= 14 ? v.getUint8(13) : 0;
    gaugeStatus.log = n >= 15 ? v.getUint8(14) : 0;
  } else if (type === 0x03) {
    Logs.onChunk(v);                             // log file download
  } else if (type === 0x04 && n >= 37) {   // GPS and lap timer
    const d = v.getInt32(30, true);
    Object.assign(gpsStatus, { fix: v.getUint8(2), sats: v.getUint8(3), lat: v.getInt32(4, true) / 1e7, lon: v.getInt32(8, true) / 1e7,
      kmh: v.getUint16(12, true) / 10, course: v.getUint16(14, true) / 10, lap: v.getUint16(16, true), cur: v.getUint32(18, true),
      last: v.getUint32(22, true), best: v.getUint32(26, true), delta: d === -2147483648 ? null : d, sector: v.getUint8(34),
      progress: v.getUint8(35), gates: v.getUint8(36), t: now });
  }
}

// ---------------- Connection ----------------
// Connect button: outlined = not connected, blinking dashed = connecting, solid amber = connected
function setState(text, isConnected) {
  const busy = !isConnected && text.endsWith("…");
  $("state").textContent = text;
  const b = $("connectBtn");
  b.textContent = isConnected ? "Connected" : busy ? "Connecting" : "Connect";
  b.classList.toggle("connected", isConnected);
  b.classList.toggle("connecting", busy);
}

// Message under the header, for connection help and problems. Tap to close.
function linkMsg(text) {
  const m = $("linkMsg");
  if (m.textContent === text && m.hidden === !text) return;
  m.textContent = text; m.hidden = !text;
  if (gaugeTab) setTimeout(layoutFaces, 0);
}
$("linkMsg").onclick = () => linkMsg("");

const STEP_WAIT = 20000;                          // longest wait for each connection step
const PIN_WAIT = 60000;                           // first command: a new phone has to type the gauge's PIN here
const PIN_HINT = "Waiting for the PIN. Swipe the gauge to its Setup page to see it, then type it in when Android asks. No PIN box? Check your notifications.";
const pause = ms => new Promise(r => setTimeout(r, ms));
let linking = false, linkNo = 0, abortLink = null, retryTimer = 0;

// Forget the current link. Anything still waiting for a reply is told, so nothing hangs.
function clearLink(why) {
  connected = false; rxC = null; linkNo++;
  const w = waiters; waiters = []; lineBuf = "";
  w.forEach(x => { clearTimeout(x.timer); x.reject(new Error(why)); });
}

// Connect and check that the gauge really answers. Only one attempt runs at a time, and every step has a time limit.
async function openLink() {
  if (linking) throw new Error("already connecting");
  linking = true; clearTimeout(retryTimer);
  clearLink("connection restarted");
  linkMsg(""); setState("Connecting…", false);
  const target = dev;
  let hint = 0, reached = false;
  const gone = new Promise((_, rej) => { abortLink = rej; });
  const step = (p, ms = STEP_WAIT) => {
    let t; const late = new Promise((_, rej) => { t = setTimeout(() => rej(new Error("the gauge did not answer in time")), ms); });
    return Promise.race([p, gone, late]).finally(() => clearTimeout(t));
  };
  try {
    const server = await step(target.gatt.connect());
    reached = true;
    hint = setTimeout(() => linkMsg(PIN_HINT), 3000);        // a phone that is already paired is through before this shows
    const svc = await step(server.getPrimaryService(SVC));
    const rx = await step(svc.getCharacteristic(RX));
    const txC = await step(svc.getCharacteristic(TX));
    const liveC = await step(svc.getCharacteristic(LIVE));
    txC.addEventListener("characteristicvaluechanged", onTx);
    liveC.addEventListener("characteristicvaluechanged", onLive);
    await step(txC.startNotifications(), PIN_WAIT);          // Android may ask for the PIN here or at the first command
    await step(liveC.startNotifications(), PIN_WAIT);
    rxC = rx;
    let info = null;
    for (let i = 1; !info; i++) {                            // right after pairing the first try can fail, so ask again
      try {
        const r = await step(cmd({ cmd: "info" }, { linkUp: true, writeMs: PIN_WAIT }), PIN_WAIT + REPLY_WAIT);
        if (!r.ok) throw new Error(r.err || "bad reply");
        info = r;
      } catch (err) {
        if (i >= 3 || !target.gatt.connected) throw err;
        await step(pause(1000));
      }
    }
    gaugeInfo = info;
    connected = true; retryMs = 2000; lastWarnMask = -1;
    localStorage.setItem("pairedOk", "1");                   // the pairing steps are not needed on this phone again
    setState("Connected", true);
  } catch (err) {
    clearLink("connection failed");
    err.reached = reached;
    try { target.gatt.disconnect(); } catch {}               // also cancels an attempt that is still trying
    throw err;
  } finally {
    clearTimeout(hint); linking = false; abortLink = null;
    linkMsg("");
  }
  afterLink();                                               // not waited for: a slow reply here is not a lost connection
}

async function afterLink() {
  const link = linkNo, info = gaugeInfo;
  $("devInfo").innerHTML = `<p>${info.name || "BPD Gauge"}</p>Firmware ${info.fw}, protocol ${info.proto}`;
  await cmd({ cmd: "time", t: Math.floor(Date.now() / 1000), tz: -new Date().getTimezoneOffset() }).catch(() => {});   // dates the logs
  await subscribe().catch(() => subscribe()).catch(() => {});
  if (link !== linkNo) return;
  await loadSettings().catch(() => { if (link === linkNo) linkMsg("Connected, but the gauge's settings did not load. Go to Setup and tap Reload from gauge."); });
}

// Only ask for what's on screen: every CAN ID on the Live tab, otherwise just the IDs the
// gauge faces, warnings and Keypad use. Fewer IDs leave room for faster update rates.
const FACE_IDS = [0x360, 0x361, 0x362, 0x368, 0x372, 0x3E0, 0x3E1, 0x3E4, 0x3E9];
let liveTab = false;
async function subscribe() {
  if (connected) await cmd({ cmd: "sub", ids: liveTab ? [] : FACE_IDS, hz: +$("rate").value });
}

function onDisconnected(e) {
  if (e && e.target !== dev) return;              // a gauge we no longer use
  if (linking) { if (rxC && abortLink) abortLink(new Error("the gauge disconnected")); return; }   // openLink reports it
  if (!connected) return;                         // we closed it ourselves after a failed attempt
  clearLink("the gauge disconnected");
  linkMsg("");
  diagWarns = []; renderDiag(); Prof.renderBar();
  $("gpsBanner").hidden = true;
  setState(userDisconnect ? "Not connected" : "Reconnecting…", false);
  if (!userDisconnect) retryLater();
}

function retryLater() { clearTimeout(retryTimer); retryTimer = setTimeout(tryReconnect, retryMs); }   // never more than one waiting

async function tryReconnect() {
  if (connected || linking || userDisconnect || !dev) return;
  try { await openLink(); }
  catch {
    if (userDisconnect) { setState("Not connected", false); return; }
    retryMs = Math.min(retryMs * 1.5, 10000); setState("Reconnecting…", false); retryLater();
  }
}

// Stop connecting or reconnecting (tapping the button while it says Connecting)
function stopLinking() {
  userDisconnect = true; clearTimeout(retryTimer);
  if (abortLink) abortLink(new Error("cancelled"));
  setState("Not connected", false);
}

// First time on this phone: Android's own pop-up only says Allow or Pair, so explain the PIN before it appears
if (localStorage.getItem("pairedOk") === null && Prof.active() && Prof.active().lastConnected) localStorage.setItem("pairedOk", "1");   // connected before this version
let pairStepsOpen = false;
async function pairSteps() {
  if (pairStepsOpen) return false;
  pairStepsOpen = true;
  const go = await Prof.modal((box, close) => {
    box.innerHTML = `<h3>First time on this phone</h3>
      <ol class="psteps"><li>Swipe the <b>gauge</b> to its <b>Setup</b> page. It shows a 6-digit PIN.</li>
      <li>Pick the gauge from the list, then tap <b>Allow</b> or <b>Pair</b> when Android asks.</li>
      <li><b>Type in the PIN.</b> If no PIN box appears, pull down your notifications and tap the pairing request.</li></ol>
      <div class="actions"><button class="btn" id="psGo" type="button">I can see the PIN</button><button class="btn ghost" id="psNo" type="button">Cancel</button></div>`;
    box.querySelector("#psGo").onclick = () => close(true);
    box.querySelector("#psNo").onclick = () => close(false);
  });
  pairStepsOpen = false;
  return go;
}

async function connectClicked() {
  if (connected) { if (confirm("Disconnect from the gauge?")) { userDisconnect = true; dev.gatt.disconnect(); } return; }
  if (!navigator.bluetooth) { alert("This browser has no Bluetooth support. Use Chrome on Android or Windows."); return; }
  if (linking || $("connectBtn").classList.contains("connecting")) { stopLinking(); return; }
  userDisconnect = false; retryMs = 2000;
  try {
    if (localStorage.getItem("pairedOk") !== "1" && !await pairSteps()) return;
    if (!dev) {
      dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [SVC] }] });
      localStorage.setItem("gaugeId", dev.id);    // remembered for connecting automatically next time
      dev.addEventListener("gattserverdisconnected", onDisconnected);
    }
    await openLink();
  } catch (err) {
    setState("Not connected", false);
    if (userDisconnect || err.name === "NotFoundError" && !dev) return;   // cancelled
    dev = null;                                   // the next tap shows the list of gauges again
    if (err.reached) localStorage.setItem("pairedOk", "0");   // it was in range but pairing may be the problem: show the steps next time
    linkMsg(`Could not connect: ${err.message}. Tap Connect to try again. If it keeps failing, forget the gauge in Android's Bluetooth settings, then connect and enter the PIN shown on its Setup page.`);
  }
}

// ---------------- Units ----------------
const PU = ["kPa", "bar", "psi"], TU = ["°C", "°F"], SU = ["km/h", "mph"];
const units = () => ({ pu: S ? S.pu : 0, tu: S ? S.tu : 0, su: S ? S.su : 0 });

function fmtChannel(c, raw) {
  const v = c.f(raw), u = units();
  switch (c.kind) {
    case "p":  return u.pu === 0 ? [v.toFixed(0), "kPa"] : u.pu === 1 ? [(v / 100).toFixed(2), "bar"] : [(v / 6.894757).toFixed(1), "psi"];
    case "pa": return u.pu === 0 ? [v.toFixed(1), "kPa abs"] : u.pu === 1 ? [(v / 100).toFixed(3), "bar abs"] : [(v / 6.894757).toFixed(2), "psi abs"];
    case "t":  { const C = v - 273.15; return [(u.tu ? C * 9 / 5 + 32 : C).toFixed(0), TU[u.tu]]; }
    case "s":  return [(u.su ? v / 1.609344 : v).toFixed(0), SU[u.su]];
    case "b":  return [v ? "On" : "Off", ""];
    case "e":  return [c.map[v] !== undefined ? c.map[v] : String(v), ""];
    default: {
      const dp = c.unit === "λ" ? 3 : (c.f === d10 || c.f === gp) ? 1 : c.f === d100 ? 2 : 0;
      return [v.toFixed(dp), c.unit];
    }
  }
}

// Gauge-calculated values shown alongside the Haltech channels
const DERIVED = [
  { key: "d_boost", name: "Boost", get: () => {
      const m = frames[0x360], b = frames[0x372];
      if (!m) return null;
      const map = haltechRaw(m.data, "2:7", "3:0", false) / 10;
      const baro = b ? haltechRaw(b.data, "6:7", "7:0", false) / 10 : 101.3;
      return fmtChannel({ kind: "p", f: x => x }, map - baro);
    }, t: () => frames[0x360] && frames[0x360].t },
  { key: "d_speed", name: "Speed (gauge, tyre corrected)", get: () => gaugeStatus.kmh === null ? null : fmtChannel({ kind: "s", f: x => x }, gaugeStatus.kmh), t: () => gaugeStatus.t },
  { key: "d_gear", name: "Gear (gauge)", get: () => gaugeStatus.gear === null ? null : [gaugeStatus.gear < 0 ? "R" : gaugeStatus.gear === 0 ? "N" : String(gaugeStatus.gear), ""], t: () => gaugeStatus.t },
];

function channelValue(key) {
  const d = DERIVED.find(x => x.key === key);
  const now = performance.now();
  if (d) { const t = d.t(); if (!t || now - t > 2000) return null; return d.get(); }
  const c = H.find(x => x.key === key);
  const f = c && frames[c.id];
  if (!f || now - f.t > 2000) return null;
  return fmtChannel(c, haltechRaw(f.data, c.from, c.to, c.sg));
}
const channelName = key => (DERIVED.find(x => x.key === key) || H.find(x => x.key === key) || { name: key }).name;

// ---------------- Live tab ----------------
const findKey = (id, name) => (H.find(c => c.id === id && c.name === name) || {}).key;
let pins = JSON.parse(localStorage.getItem("pins") || "null") || [
  "d_boost", findKey(0x360, "RPM"), findKey(0x361, "Oil pressure"), findKey(0x3E0, "Coolant temperature"),
  findKey(0x368, "Wideband sensor 1"), findKey(0x372, "Target boost")].filter(Boolean);
const rowEls = {};

function savePins() { localStorage.setItem("pins", JSON.stringify(pins)); buildPinned(); syncPinButtons(); }
function togglePin(key) { pins = pins.includes(key) ? pins.filter(k => k !== key) : [...pins, key]; savePins(); }

function buildPinned() {
  $("pinned").innerHTML = pins.length
    ? `<div class="tiles">${pins.map(k => `<div class="tile" data-k="${k}"><div class="n">${channelName(k)}</div><span class="v">--</span><span class="u"></span></div>`).join("")}</div>`
    : `<div class="empty">Nothing pinned. Use Choose pinned channels, or tap ☆ next to any channel below.</div>`;
}

// Pinned picker: every channel with a tick box
function buildPinPicker() {
  const q = $("pinSearch").value.trim().toLowerCase();
  const all = [...DERIVED.map(d => ({ key: d.key, name: d.name })), ...H.map(c => ({ key: c.key, name: c.name }))];
  $("pinGrid").innerHTML = all.filter(c => !q || c.name.toLowerCase().includes(q)).map(c => { const on = pins.includes(c.key);
    return `<span class="chipck${on ? " sel" : ""}" data-pk="${c.key}" style="${on ? "color:var(--amber)" : ""}"><span class="dx${on ? " on" : ""}"></span>${c.name}</span>`; }).join("");
  $("pinGrid").querySelectorAll("[data-pk]").forEach(e => e.onclick = () => { togglePin(e.dataset.pk); buildPinPicker(); });
}
$("pinEdit").onclick = () => { const show = $("pinPick").hidden; $("pinPick").hidden = !show; $("pinEdit").textContent = show ? "Hide channel picker" : "Choose pinned channels"; if (show) buildPinPicker(); };
$("pinDone").onclick = () => { $("pinPick").hidden = true; $("pinEdit").textContent = "Choose pinned channels"; };
$("pinNone").onclick = () => { if (confirm("Remove every pinned channel?")) { pins = []; savePins(); buildPinPicker(); } };
$("pinSearch").oninput = buildPinPicker;

// Which channels the Live list shows (remembered). "In use" learns as data arrives and is kept,
// so channels that only change while driving (boost, speed) stay listed once they've been seen.
const usedKeys = new Set(JSON.parse(localStorage.getItem("usedKeys") || "[]"));
let usedDirty = false, usedSaved = 0;
$("showMode").value = localStorage.getItem("showMode") || "used";
$("showMode").addEventListener("change", () => localStorage.setItem("showMode", $("showMode").value));

function buildChannelList() {
  const groups = [{ title: "Gauge", items: DERIVED.map(d => ({ key: d.key, name: d.name })) }];
  let last = -1;
  H.forEach(c => {
    if (c.id !== last) { groups.push({ id: c.id, items: [] }); last = c.id; }
    groups[groups.length - 1].items.push({ key: c.key, name: c.name });
  });
  // Name each CAN frame by what's in it, with its ID after in small text
  groups.forEach(g => { if (g.id === undefined) return;
    const names = g.items.map(i => i.name);
    g.title = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "") +
      `<span class="sm">CAN ID 0x${g.id.toString(16).toUpperCase()}</span>`; });
  $("channels").innerHTML = groups.map(g => `<div class="grp" data-grp>${g.title}</div>` + g.items.map(i =>
    `<div class="row stale" data-k="${i.key}" data-name="${i.name.toLowerCase()}">
      <button class="pin" type="button" aria-pressed="false" aria-label="Pin ${i.name}" data-pin="${i.key}">☆</button>
      <span>${i.name}</span><span class="v">--</span></div>`).join("")).join("");
  $("channels").querySelectorAll(".row").forEach(r => rowEls[r.dataset.k] = r);
  $("channels").querySelectorAll("[data-pin]").forEach(b => b.onclick = () => togglePin(b.dataset.pin));
  syncPinButtons();
}

function syncPinButtons() {
  document.querySelectorAll("[data-pin]").forEach(b => {
    const on = pins.includes(b.dataset.pin);
    b.setAttribute("aria-pressed", on); b.textContent = on ? "★" : "☆";
  });
}

function refreshLive() {
  // Pinned tiles
  document.querySelectorAll("#pinned .tile").forEach(t => {
    const r = channelValue(t.dataset.k);
    t.querySelector(".v").textContent = r ? r[0] : "--";
    t.querySelector(".u").textContent = r ? r[1] : "";
  });
  // Channel list
  const q = $("search").value.trim().toLowerCase(), mode = $("showMode").value;
  const now = performance.now();
  let hiddenUnused = 0;
  for (const k in rowEls) {
    const row = rowEls[k], r = channelValue(k);
    // A channel counts as "in use" once its raw value has been anything other than zero / off.
    // Haltech sends every channel whether it's set up or not; unused ones stay at zero.
    const c = H.find(x => x.key === k), f = c && frames[c.id];
    if (c && f && now - f.t < 2000 && !usedKeys.has(k) && haltechRaw(f.data, c.from, c.to, c.sg) !== 0) { usedKeys.add(k); usedDirty = true; }
    const unused = c && !usedKeys.has(k);
    row.querySelector(".v").textContent = r ? `${r[0]} ${r[1]}`.trim() : "--";
    row.classList.toggle("stale", !r);
    const hideForMode = mode === "used" ? (!r || unused) : mode === "data" ? !r : false;
    if (mode === "used" && r && unused) hiddenUnused++;
    row.hidden = (q && !row.dataset.name.includes(q)) || hideForMode;
  }
  if (usedDirty && now - usedSaved > 5000) { usedSaved = now; usedDirty = false; localStorage.setItem("usedKeys", JSON.stringify([...usedKeys])); }
  $("usedNote").textContent = mode === "used" ? (hiddenUnused ? `Hiding ${hiddenUnused} channels that have only ever read zero or off. Anything that changes shows up automatically.` : "") : "";
  // Status chips
  const chips = [];
  chips.push(`<span class="chip">${connected ? "Connected" : "Not connected"}</span>`);
  const sp = channelValue("d_speed"), gr = channelValue("d_gear");
  if (sp) chips.push(`<span class="chip">${sp[0]} ${sp[1]}</span>`);
  if (gr) chips.push(`<span class="chip">Gear ${gr[0]}</span>`);
  if (gaugeStatus.log & 2) chips.push(`<span class="chip alarm">REC</span>`);
  if (gaugeStatus.sim) chips.push(`<span class="chip alarm">SIMULATOR (fake data)</span>`);
  if (gaugeStatus.warn) chips.push(`<span class="chip alarm">WARNING</span>`);
  $("simBtn").textContent = gaugeStatus.sim ? "Stop simulator" : "Start simulator";
  // The Gauge tab always says when its numbers are not from the car
  const src = !connected && Demo.running ? "DEMO DATA: made up, not from the car" : connected && gaugeStatus.sim ? "SIMULATOR: the gauge is sending fake data" : "";
  $("srcBanner").hidden = !src; if (src) $("srcBanner").textContent = src;
  $("statusChips").innerHTML = chips.join("");
  refreshKeypad();
}

// ---------------- Keypad tab ----------------
let keyLabels = JSON.parse(localStorage.getItem("keyLabels") || "null") ||
  Object.fromEntries(Array.from({ length: 15 }, (_, i) => [i + 1, i === 0 ? "Boost +" : i === 1 ? "Boost −" : i === 2 ? "Rot idle" : `Button ${i + 1}`]));
let renameMode = false;

function buildKeypad() {
  $("keypad").innerHTML = Array.from({ length: 15 }, (_, i) =>
    `<button class="key" type="button" data-b="${i + 1}">${keyLabels[i + 1]}<small>Button ${i + 1}</small></button>`).join("") +
    `<button class="btn ghost" type="button" id="renameBtn" style="grid-column:1/-1">${renameMode ? "Done renaming" : "Rename buttons"}</button>`;
  $("renameBtn").onclick = () => { renameMode = !renameMode; buildKeypad(); };
  document.querySelectorAll(".key").forEach(k => {
    const b = +k.dataset.b;
    let timer = null, long = false;
    k.onpointerdown = () => {
      if (renameMode) return;
      long = false;
      timer = setTimeout(async () => {          // held 1 s: latch on / off
        long = true;
        const on = !((gaugeStatus.held >> (b - 1)) & 1);
        try { await cmd({ cmd: "hold", btn: b, on: on ? 1 : 0 }); } catch (e) { alert(e.message); }
      }, 1000);
    };
    const cancel = () => { clearTimeout(timer); timer = null; };
    k.onpointerleave = cancel;
    k.onpointerup = async () => {
      if (renameMode) {
        const n = prompt(`Name for button ${b}`, keyLabels[b]);
        if (n) { keyLabels[b] = n; localStorage.setItem("keyLabels", JSON.stringify(keyLabels)); buildKeypad(); }
        return;
      }
      if (!timer) return;
      cancel();
      if (long) return;
      if ((gaugeStatus.held >> (b - 1)) & 1) { await cmd({ cmd: "hold", btn: b, on: 0 }).catch(e => alert(e.message)); return; }
      try { await cmd({ cmd: "key", btn: b }); } catch (e) { alert(e.message); }
    };
  });
}

function refreshKeypad() {
  document.querySelectorAll(".key").forEach(k => k.classList.toggle("held", !!((gaugeStatus.held >> (+k.dataset.b - 1)) & 1)));
  const tp = channelValue(findKey(0x3E4, "Rotary trim pot 1")), tb = channelValue(findKey(0x372, "Target boost"));
  $("trimChips").innerHTML = `<span class="chip">Trim position ${tp ? tp[0] : "--"}</span><span class="chip">Target boost ${tb ? tb.join(" ") : "--"}</span>`;
}

// ---------------- Settings tab ----------------
const PAGES = ["Boost", "Oil", "AFR", "RPM and speed", "Coolant", "Fuel pressure", "Intake air temp", "Monitor", "CAN keypad", "Alerts", "Lap timer", "Face"];
const pTo = (k, u) => u == 0 ? k : u == 1 ? k / 100 : k / 6.894757, pFrom = (v, u) => u == 0 ? v : u == 1 ? v * 100 : v * 6.894757;
const tTo = (c, u) => u == 1 ? c * 9 / 5 + 32 : c, tFrom = (v, u) => u == 1 ? (v - 32) * 5 / 9 : v;
const WARN = [
  { key: "w_op", title: "Low oil pressure", f: [["w_op", "Below", "p"], ["w_op_rpm", "Only above (rpm)", "r"]] },
  { key: "w_clt", title: "Coolant hot", f: [["w_clt", "Above", "t"]] },
  { key: "w_lean", title: "Lean on boost", f: [["w_lean", "Leaner than (lambda)", "l"], ["w_lean_bst", "Only above boost", "p"]] },
  { key: "w_bst", title: "Overboost", f: [["w_bst", "Above", "p"]] },
  { key: "w_ot", title: "Oil hot", f: [["w_ot", "Above", "t"]] },
  { key: "w_shift", title: "Shift light and redline", f: [["w_shift", "At (rpm)", "r"]] },
  { key: "w_cp", title: "Coolant pressure high", f: [["w_cp", "Above", "p"]] },
  { key: "w_fd", title: "Fuel pressure low (fuel minus boost)", f: [["w_fd", "Below", "p"]] },
  { key: "w_iat", title: "Intake air hot", f: [["w_iat", "Above", "t"]] },
  { key: "w_bat", title: "Battery low (engine running)", f: [["w_bat", "Below (V)", "v"]] },
  { key: "w_duty", title: "Injector duty high", f: [["w_duty", "Above (%)", "r"]] }];
const uLbl = k => k == "p" ? PU[S.pu] : k == "t" ? TU[S.tu] : "";
const shown = (v, k) => k == "p" ? pTo(v, S.pu).toFixed(S.pu == 1 ? 2 : S.pu == 2 ? 1 : 0) : k == "t" ? tTo(v, S.tu).toFixed(0) : k == "l" ? (+v).toFixed(2) : k == "v" ? (+v).toFixed(1) : Math.round(v);
// Pressures are stored by the gauge to one decimal place, so round here or the app and gauge disagree by rounding alone
const metric = (v, k) => { v = parseFloat(v); if (k == "p") return Math.round(pFrom(v, S.pu) * 10) / 10; return k == "t" ? tFrom(v, S.tu) : v; };
const fld = (id, label, attrs = "") => `<div><label for="${id}">${label}</label><input id="${id}" inputmode="decimal" ${attrs}></div>`;
const sel = (id, label, opts) => `<div><label for="${id}">${label}</label><select id="${id}">${opts.map((o, i) => `<option value="${Array.isArray(o) ? o[0] : i}">${Array.isArray(o) ? o[1] : o}</option>`).join("")}</select></div>`;

async function loadSettings(adopt) {
  const r = await cmd({ cmd: "get" });
  if (r.ok) {
    S = r.settings;
    await Prof.onConnect(gaugeInfo, S, !!adopt);        // compares with this device's saved copy; asks only when they differ
    rebuildNav(); renderSettings(); buildFaces(); Prof.renderBar(); Prof.renderDevice();
  }
  await Logs.refresh().catch(() => {});
  if ($("logSettings")) Logs.renderSettings($("logSettings"));
  if ($("gpsBox")) Track.render($("gpsBox"));
}

// Turn each heading into a drop-down section; everything up to the next heading (or an
// always-visible ".keep" block such as the save buttons) folds away. Open/closed is remembered.
function collapseSections(box) {
  const open = JSON.parse(localStorage.getItem("secOpen") || "{}");
  [...box.querySelectorAll(":scope > h2")].forEach(h => {
    const d = document.createElement("details"), sm = document.createElement("summary"), body = document.createElement("div");
    const key = h.textContent;
    d.className = "sec"; sm.innerHTML = `<span>${h.textContent}</span><span class="pm" aria-hidden="true"></span>`; body.className = "secbody";
    d.open = !!open[key];
    let n = h.nextElementSibling;
    while (n && n.tagName !== "H2" && !n.classList.contains("keep")) { const next = n.nextElementSibling; body.appendChild(n); n = next; }
    h.replaceWith(d); d.append(sm, body);
    d.addEventListener("toggle", () => { open[key] = d.open; localStorage.setItem("secOpen", JSON.stringify(open)); if (d.open) Track.redraw(); });
  });
}

const SHIFT_COLOURS = [["Amber", "#FFB000"], ["Red", "#FF3B1F"], ["BPD pink", "#ED008C"], ["Blue", "#2EC4FF"], ["Green", "#7CFF4F"], ["White", "#FFFFFF"]];

function renderSettings() {
  S.lam = 1;                                     // lambda only: no AFR / stoich setting
  const tyre = (p, title) => `<div class="card"><p>${title}</p><div class="grid3">${fld(p + "w", "Width")}${fld(p + "a", "Profile")}${fld(p + "r", "Rim (in)")}</div></div>`;
  $("settingsBody").innerHTML = `
  <div class="card"><label class="ck2"><input type="checkbox" id="gpsFitted" ${Prof.fitted().gps ? "checked" : ""}> GPS module fitted (lap timer)</label>
    <div class="lead" style="margin:6px 0 0">Turns the lap timer tab and the lap timer gauge page on or off together. Switch it off if this car has no GPS module. Ticking or unticking it updates your saved profile straight away, and the gauge too when it is connected.</div></div>
  <h2>Pages the gauge shows</h2><p class="lead">Tick the pages that appear on the gauge, and use the arrows to set their order. Swiping the gauge moves through them in this order. The ticked pages are also the choices in the Edit drop-down on the Gauge tab. Turn on oil, fuel pressure, AFR or any other page your car has sensors for. A page with no sensor fitted shows zero.</p><div class="list" id="pagesBox"></div>
  <div class="card"><label class="ck2"><input type="checkbox" id="showGear" ${localStorage.getItem("showGear") === "1" ? "checked" : ""} onchange="localStorage.setItem('showGear', this.checked ? '1' : '0'); document.getElementById('gearAdv').hidden = !this.checked"> Show gearing and tyre settings</label>
    <div class="lead" style="margin:6px 0 0">Only needed if your gears or tyres differ from what the ECU expects. The gauge works without them.</div></div>
  <div id="gearAdv" ${localStorage.getItem("showGear") === "1" ? "" : "hidden"}>
  <h2>Gearing and tyres</h2><p class="lead">Used to work out the gear (from RPM and speed) and to correct the speed when your tyres differ from what the ECU was calibrated for. Not sure? Set Gear display to "Use ECU gear" and leave the rest.</p>
  <div class="grid" style="margin-bottom:10px">${sel("numGears", "Gears", [[4, 4], [5, 5], [6, 6]])}${fld("fd", "Final drive")}</div>
  <div class="grid3" id="gearBox" style="margin-bottom:10px"></div>
  ${tyre("r", "Rear tyres (fitted now)")}${tyre("f", "Front tyres")}${tyre("c", "Tyres the ECU speed is calibrated for")}
  ${sel("spdSrc", "ECU speed comes from", ["Use ECU speed as is", "Gearbox or rear wheels", "Front wheels", "Gauge GPS"])}
  <div style="height:10px"></div>${sel("gearSrc", "Gear display", ["Work out from RPM", "Use ECU gear", "Off"])}
  </div>
  <h2>Screen</h2><p class="lead">Brightness, the tach dial's top RPM, how long each warning shows when several are active, warning popups over the Face page, and the shift light ring and colour.</p>
  <div class="grid">${fld("bright", "Brightness (%)")}${sel("tachmax", "Tach dial max", [[7000, 7000], [8000, 8000], [9000, 9000], [10000, 10000]])}
   ${sel("acycle", "Warning swap time", [[1000, "1 s"], [1500, "1.5 s"], [2000, "2 s"], [3000, "3 s"], [4000, "4 s"], [5000, "5 s"]])}</div>
  <div class="list" style="margin-top:12px">
   <div class="lrow"><label class="ck2"><input type="checkbox" id="face_popup"> Show warning popups over the Face page</label></div>
   <div class="lrow"><label class="ck2"><input type="checkbox" id="shift_show"> Flash the shift light ring</label></div>
   <div class="lrow"><label class="ck2"><input type="checkbox" id="dbg_fps"> Show frame rate on the gauge (debug, switches off at power-off)</label></div>
   <div class="lrow"><span>Shift light colour</span><span style="display:flex;gap:8px;align-items:center">
     <select id="shift_pre" style="width:auto;min-height:36px">${SHIFT_COLOURS.map(c => `<option value="${c[1]}">${c[0]}</option>`).join("")}<option value="custom">Custom</option></select>
     <input type="color" id="shift_rgb" style="width:46px;min-height:36px;padding:2px"></span></div>
  </div>
  <h2>Units</h2><p class="lead">How pressure, temperature and speed are shown. Air-fuel mixture is always shown as lambda (1.00 is the ideal mix; lower is richer, higher is leaner), so there is no stoich setting to get wrong.</p>
  <div class="grid">${sel("pu", "Pressure", PU)}${sel("tu", "Temperature", TU)}${sel("su", "Speed", SU)}</div>
  <h2>Warnings</h2><p class="lead">Each warning can be switched on or off and has its own limit. Oil, fuel and coolant pressure warnings only make sense if that sensor is fitted. The shift light sets the RPM where the ring flashes.</p><div id="warnBox"></div>
  <div class="keep"><p class="lead"><b>Save to gauge</b> sends these settings to the gauge (or keeps them on this device if it isn't connected). <b>Reload from gauge</b> throws away unsaved edits and shows what the gauge has now.</p><div class="actions"><button class="btn pink" id="saveBtn" type="button">Save to gauge</button><button class="btn ghost" id="reloadBtn" type="button">Reload from gauge</button></div></div>
`;
  // Face popup and shift light (older gauge firmware doesn't send these, so default them)
  $("face_popup").checked = S.face_popup === undefined ? true : !!S.face_popup;
  $("shift_show").checked = S.shift_show === undefined ? true : !!S.shift_show;
  $("face_popup").onchange = e => { S.face_popup = e.target.checked ? 1 : 0; sendTick({ face_popup: S.face_popup }); };
  $("shift_show").onchange = e => { S.shift_show = e.target.checked ? 1 : 0; sendTick({ shift_show: S.shift_show }); };
  $("dbg_fps").onchange = () => cmd({ cmd: "fps", on: $("dbg_fps").checked ? 1 : 0 }).catch(() => { $("dbg_fps").checked = false; });
  const hex = "#" + ((S.shift_rgb === undefined ? 0xFFB000 : S.shift_rgb) >>> 0).toString(16).padStart(6, "0").toUpperCase();
  $("shift_rgb").value = hex;
  $("shift_pre").value = SHIFT_COLOURS.some(c => c[1] === hex) ? hex : "custom";
  $("shift_pre").onchange = () => { if ($("shift_pre").value !== "custom") $("shift_rgb").value = $("shift_pre").value; };
  $("shift_rgb").oninput = () => { const v = $("shift_rgb").value.toUpperCase(); $("shift_pre").value = SHIFT_COLOURS.some(c => c[1] === v) ? v : "custom"; };
  collapseSections($("settingsBody"));

  ["fd", "rw", "ra", "rr", "fw", "fa", "fr", "cw", "ca", "cr", "spdSrc", "gearSrc", "pu", "tu", "su", "bright", "tachmax", "numGears", "acycle"]
    .forEach(k => { if (S[k] !== undefined) $(k).value = S[k]; });
  const gears = () => { $("gearBox").innerHTML = Array.from({ length: +$("numGears").value }, (_, i) => fld("g" + (i + 1), "Gear " + (i + 1))).join("");
    for (let i = 1; i <= +$("numGears").value; i++) $("g" + i).value = S["g" + i]; };
  gears();
  $("numGears").onchange = () => { readForm(); gears(); };
  ["pu", "tu"].forEach(k => $(k).onchange = () => { readWarns(); S[k] = +$(k).value; renderWarns(); });
  $("gpsFitted").onchange = e => {
    Prof.setFeature("gps", e.target.checked);
    sendTick({ on: S.on });
    // GPS only starts after a restart: offer it rather than do it
    if (connected && confirm("GPS changes take effect after the gauge restarts. Restart it now?")) cmd({ cmd: "restart" }).catch(() => {});
  };
  renderPages(); renderWarns();
  WARN.forEach(w => $(w.key + "_on").onchange = e => { S[w.key + "_on"] = e.target.checked ? 1 : 0; sendTick({ [w.key + "_on"]: S[w.key + "_on"] }); });
  $("saveBtn").onclick = saveSettings;
  $("reloadBtn").disabled = !connected;
  $("reloadBtn").onclick = () => loadSettings(true).catch(e => $("msg").textContent = e.message);
}

function renderPages() {
  if (S.order.length < PAGES.length) {               // older gauge firmware: only its own pages
    S.order = S.order.filter(p => p < PAGES.length);
  }
  $("pagesBox").innerHTML = S.order.map((p, i) => `<div class="pg"><input type="checkbox" aria-label="Show ${PAGES[p]}" data-on="${p}" ${S.on[p] ? "checked" : ""} style="width:24px;height:24px;min-height:0">
    <span>${PAGES[p]}</span><button class="mv" type="button" data-up="${i}" ${i == 0 ? "disabled" : ""} aria-label="Move ${PAGES[p]} earlier">↑</button>
    <button class="mv" type="button" data-dn="${i}" ${i == S.order.length - 1 ? "disabled" : ""} aria-label="Move ${PAGES[p]} later">↓</button></div>`).join("");
  $("pagesBox").querySelectorAll("[data-on]").forEach(c => c.onchange = () => { S.on[c.dataset.on] = c.checked ? 1 : 0; sendTick({ on: S.on }); });
  $("pagesBox").querySelectorAll("[data-up]").forEach(b => b.onclick = () => { const i = +b.dataset.up; [S.order[i - 1], S.order[i]] = [S.order[i], S.order[i - 1]]; renderPages(); });
  $("pagesBox").querySelectorAll("[data-dn]").forEach(b => b.onclick = () => { const i = +b.dataset.dn; [S.order[i + 1], S.order[i]] = [S.order[i], S.order[i + 1]]; renderPages(); });
}

// Tick boxes are sent to the gauge as soon as they change, while it is connected. Numbers still wait for Save.
// Only the changed setting is sent; the gauge keeps every setting it was not sent.
async function sendTick(fields) {
  if (!connected || !S) return;
  try {
    const r = await cmd({ cmd: "set", ...fields });
    $("msg").textContent = r.ok ? "Sent to the gauge." : "Not sent: " + r.err;
  } catch (e) { $("msg").textContent = "Not sent: " + e.message; }
}
function renderWarns() {
  $("warnBox").innerHTML = WARN.map(w => `<div class="card"><div class="chk" style="margin-bottom:8px"><input type="checkbox" id="${w.key}_on" ${S[w.key + "_on"] ? "checked" : ""}>
    <label for="${w.key}_on" style="margin:0;color:var(--ink);font-size:1rem">${w.title}</label></div>
    <div class="grid">${w.f.map(([k, l, t]) => `<div><label for="${k}">${l} ${uLbl(t)}</label><input id="${k}" inputmode="decimal" value="${shown(S[k], t)}"></div>`).join("")}</div></div>`).join("");
}
function readWarns() { WARN.forEach(w => { S[w.key + "_on"] = $(w.key + "_on").checked ? 1 : 0; w.f.forEach(([k, , t]) => { if ($(k).value !== "") S[k] = metric($(k).value, t); }); }); }

function readForm() {
  ["fd", "rw", "ra", "rr", "fw", "fa", "fr", "cw", "ca", "cr", "bright"].forEach(k => S[k] = parseFloat($(k).value));
  ["numGears", "spdSrc", "gearSrc", "tachmax", "acycle"].forEach(k => S[k] = +$(k).value);
  for (let i = 1; i <= 6; i++) if ($("g" + i)) S["g" + i] = parseFloat($("g" + i).value);
  S.face_popup = $("face_popup").checked ? 1 : 0;
  S.shift_show = $("shift_show").checked ? 1 : 0;
  S.shift_rgb = parseInt($("shift_rgb").value.slice(1), 16);
  readWarns();
}

async function saveSettings() {
  readForm();
  S.pu = +$("pu").value; S.tu = +$("tu").value; S.su = +$("su").value;
  if (!connected) {                              // away from the gauge: keep it on this device, ask to send next time
    Prof.saveLocal(); Prof.renderBar();
    $("msg").textContent = "Saved on this device. It will ask to send these to the gauge next time you connect.";
    return;
  }
  $("msg").textContent = "Saving…";
  try {
    const r = await cmd({ cmd: "set", ...S });
    if (r.ok) Prof.snapshot();
    $("msg").textContent = r.ok ? "Saved. The gauge has updated." : "Not saved: " + r.err;
    Prof.renderBar();
  } catch (e) { $("msg").textContent = "Not saved: " + e.message; }
}

// ---------------- Device tab ----------------
$("simBtn").onclick = async () => {
  try { const r = await cmd({ cmd: "sim", on: gaugeStatus.sim ? 0 : 1 }); if (!r.ok) alert(r.err); } catch (e) { alert(e.message); }
};
$("cmdSend").onclick = () => cmd($("cmdIn").value.trim()).catch(e => logConsole("!", e.message));
$("forgetBtn").onclick = () => { if (connected) { userDisconnect = true; dev.gatt.disconnect(); } };
$("defaultsBtn").onclick = async () => {
  if (!confirm("Reset every gauge setting to its defaults?")) return;
  try { const r = await cmd({ cmd: "defaults" }); if (r.ok) setTimeout(() => loadSettings(true), 1500); else alert(r.err); } catch (e) { alert(e.message); }
};

// ---------------- Gauge screen tab ----------------
// A grid of gauge faces sized to the screen. Each device keeps its own layout, so a phone
// and a laptop can show different numbers of gauges. The grid works out the column count
// that makes the faces as big as possible, and stops adding once faces would get smaller
// than MIN_FACE (still readable).
const FACE_GAP = 12, MAX_FACE = 900, BAR_H = 56;   // BAR_H = edit bar height (50px) + its top margin (6px)
const MIN_FACE = 160;                                            // smallest face we allow (screen px); one more gauge than fit starts a new screen
const SIMPLE_BELOW = 270;                                        // faces smaller than this drop the fine detail
const minFace = () => MIN_FACE;
const faceOpts = size => ({ clear: localStorage.getItem("faceStyle") === "clear", simple: size < SIMPLE_BELOW });
let gaugeTab = true, editMode = false, faceSizePx = 300;
// A "screen" is a group of gauges that share the display. Each gauge on it shows one gauge page (Boost, IAT ...).
// Saved as an array of screens. An older flat list (gaugeTiles) becomes screen 1, split later if too many fit.
let screens = JSON.parse(localStorage.getItem("gaugeScreens") || "null"), needSplit = false;
if (!Array.isArray(screens) || !screens.length || !screens.every(s => Array.isArray(s) && s.length)) {
  const old = JSON.parse(localStorage.getItem("gaugeTiles") || "null");
  screens = [Array.isArray(old) && old.length ? old : [0]];
  needSplit = screens[0].length > 1;
}
let curScreen = Math.min(+localStorage.getItem("gaugeScreenNo") || 0, screens.length - 1);
let tiles = screens[curScreen];
const tileEls = [];

const allowedPages = () => {
  if (!S || !S.order) return PAGES.map((_, i) => i);
  const list = S.order.filter(p => p < PAGES.length && S.on[p]);
  return list.length ? list : [0];
};
const saveTiles = () => {
  localStorage.setItem("gaugeScreens", JSON.stringify(screens));
  localStorage.setItem("gaugeScreenNo", String(curScreen));
};
function goScreen(n) {
  curScreen = Math.max(0, Math.min(screens.length - 1, n));
  tiles = screens[curScreen];
  saveTiles(); buildFaces();
}
const nextPage = () => { const allowed = allowedPages(), used = new Set(tiles); return allowed.find(p => !used.has(p)) ?? allowed[0]; };

// The Gauge tab is locked to the screen: it fills the space between the header and the tab bar
// and never scrolls. The faces are centred in it, so the space above and below is equal.
function sizeGaugeTab() {
  const tab = $("tab-gauge");
  if (document.fullscreenElement === tab) { tab.style.height = ""; return; }
  const top = tab.getBoundingClientRect().top, nav = document.querySelector("nav").getBoundingClientRect().height;
  tab.style.height = Math.max(200, (window.innerHeight - top - nav) / fitZoom - 8) + "px";
}
function gridSpace() {
  sizeGaugeTab();
  const box = $("faces");
  return { W: box.clientWidth || window.innerWidth / fitZoom - 32, H: box.clientHeight || window.innerHeight / fitZoom - 200 };
}
function bestFit(n, sp) {
  let best = 0, cols = 1;
  for (let c = 1; c <= n; c++) {
    const r = Math.ceil(n / c);
    const size = Math.min((sp.W - (c - 1) * FACE_GAP) / c, (sp.H - (r - 1) * FACE_GAP) / r - BAR_H);
    if (size > best) { best = size; cols = c; }
  }
  return { size: Math.floor(Math.min(best, MAX_FACE)), cols };
}
function capacity(sp) {
  let n = 1;
  while (n < 64 && bestFit(n + 1, sp).size >= minFace()) n++;
  return n;
}

function layoutFaces() {
  const sp = gridSpace();
  const fit = bestFit(tiles.length, sp);           // always fits the screen (shrinks rather than scrolls)
  const cap = capacity(sp);
  const size = Math.max(60, fit.size);
  faceSizePx = size;
  $("faces").style.gridTemplateColumns = `repeat(${fit.cols}, ${size}px)`;
  tileEls.forEach(t => t.wrap.style.width = size + "px");
  // First run after upgrading from the old single list: move gauges that no longer fit onto extra screens
  if (needSplit && $("faces").clientWidth > 0) {
    needSplit = false;
    if (screens.length === 1 && tiles.length > cap) {
      const all = screens[0]; screens = [];
      for (let i = 0; i < all.length; i += cap) screens.push(all.slice(i, i + cap));
      curScreen = 0; tiles = screens[0]; saveTiles(); buildFaces(); return;
    }
  }
  drawScreenBar();
}

// Dots (one per screen, only a marker: swipe to move) and the Edit-only buttons
function drawScreenBar() {
  const n = screens.length, box = $("gDots");
  box.hidden = n < 2;
  box.setAttribute("aria-label", `Screen ${curScreen + 1} of ${n}`);
  box.innerHTML = screens.map((_, i) => `<i class="dot${i === curScreen ? " on" : ""}"></i>`).join("");
  $("gAdd").hidden = $("gAddScreen").hidden = $("gDelScreen").hidden = !editMode;
  $("gDelScreen").disabled = n < 2;
}

// Refit whenever the space for the faces changes: the Edit toolbar, the demo banner, rotation
if (window.ResizeObserver) new ResizeObserver(() => layoutFaces()).observe($("faces"));

function buildFaces() {
  const allowed = allowedPages();
  screens = screens.map(s => s.map(t => allowed.includes(t) ? t : allowed[0]));
  tiles = screens[curScreen];
  $("faces").innerHTML = "";
  tileEls.length = 0;
  tiles.forEach((type, i) => {
    const wrap = document.createElement("div");
    wrap.className = "ft";
    const cv = document.createElement("canvas");
    cv.className = "face"; cv.width = 480; cv.height = 480;
    cv.setAttribute("aria-label", "Gauge: " + PAGES[type]);
    wrap.appendChild(cv);
    // The bar is always built and always takes its space; it is only hidden (and unclickable) outside Edit
    const ed = document.createElement("div");
    ed.className = "ed" + (editMode ? "" : " off");
    ed.innerHTML = `<select aria-label="Page for gauge ${i + 1}">${allowed.map(p => `<option value="${p}" ${p === type ? "selected" : ""}>${PAGES[p]}</option>`).join("")}</select>
      <button class="btn ghost" type="button" aria-label="Remove gauge ${i + 1}">X</button>`;
    ed.querySelector("select").onchange = e => { tiles[i] = +e.target.value; saveTiles(); };
    ed.querySelector("button").onclick = () => { if (tiles.length > 1) { tiles.splice(i, 1); saveTiles(); buildFaces(); } };   // use "Remove screen" to drop the last gauge of a screen
    wrap.appendChild(ed);
    $("faces").appendChild(wrap);
    const el = { wrap, cv, ctx: cv.getContext("2d") };
    tileEls.push(el);
    attachFaceInput(cv, i);
  });
  layoutFaces();
}

function attachFaceInput(cv, i) {                 // tap = keypad buttons, hold 2 s = reset peak. Swipes are handled for the whole tab below
  let x0 = 0, y0 = 0, holdTimer = null, held = false, moved = false;
  const pt = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * 480 / r.width, (e.clientY - r.top) * 480 / r.height]; };
  const TAP = 15;                                 // more movement than this is not a tap or a hold
  cv.onpointerdown = e => {
    [x0, y0] = pt(e); held = false; moved = !e.isPrimary;
    clearTimeout(holdTimer);
    if (!moved) holdTimer = setTimeout(() => { held = true; GaugeView.resetPeak(tiles[i]); }, 2000);
  };
  cv.onpointermove = e => {
    if (moved) return;
    const [x, y] = pt(e);
    if (Math.abs(x - x0) >= TAP || Math.abs(y - y0) >= TAP) { moved = true; clearTimeout(holdTimer); }
  };
  cv.onpointerup = e => {
    clearTimeout(holdTimer);
    if (held || moved) return;
    const [x, y] = pt(e);
    if (Math.abs(x - x0) < TAP && Math.abs(y - y0) < TAP) GaugeView.tap(tiles[i], x, y);
  };
  cv.onpointerleave = cv.onpointercancel = () => clearTimeout(holdTimer);
}

// Add gauge is never greyed out: if this screen is full, the new gauge starts a new screen
$("gAdd").onclick = () => {
  const sp = gridSpace();
  if (tiles.length >= capacity(sp)) { screens.splice(curScreen + 1, 0, [nextPage()]); goScreen(curScreen + 1); return; }
  tiles.push(nextPage());
  saveTiles(); buildFaces();
};
$("gAddScreen").onclick = () => { screens.splice(curScreen + 1, 0, [nextPage()]); goScreen(curScreen + 1); };
$("gDelScreen").onclick = () => {
  if (screens.length < 2) return;
  if (!confirm(`Remove screen ${curScreen + 1} and its ${tiles.length} gauge${tiles.length > 1 ? "s" : ""}?`)) return;
  screens.splice(curScreen, 1);
  goScreen(Math.min(curScreen, screens.length - 1));
};
$("gEdit").onclick = () => { editMode = !editMode; $("gEdit").textContent = editMode ? "Done" : "Edit"; buildFaces(); };
$("gFull").onclick = () => {
  if ($("tab-gauge").requestFullscreen) $("tab-gauge").requestFullscreen().catch(() => {});
};
// Swipe left or right anywhere on the Gauge tab to move between screens (it goes round from the last to the first).
const tabGauge = $("tab-gauge");
const SWIPE = 50;                                  // px of sideways movement that counts as a swipe
let swipeFrom = null;
function stepScreen(d) {
  const n = screens.length;
  if (n < 2) return;
  goScreen((curScreen + d + n) % n);
  $("faces").style.setProperty("--from", d > 0 ? "40px" : "-40px");
  $("faces").classList.remove("slide"); void $("faces").offsetWidth; $("faces").classList.add("slide");
}
tabGauge.addEventListener("pointerdown", e => {
  if (!e.isPrimary) { swipeFrom = null; return; }  // two fingers: not a swipe
  swipeFrom = e.target.closest("button,select") ? null : { x: e.clientX, y: e.clientY };
});
tabGauge.addEventListener("pointerup", e => {
  const s = swipeFrom; swipeFrom = null;
  if (!s) return;
  const dx = e.clientX - s.x, dy = e.clientY - s.y;
  if (Math.abs(dx) > SWIPE * fitZoom && Math.abs(dx) > Math.abs(dy) * 1.5) stepScreen(dx < 0 ? 1 : -1);
});
tabGauge.addEventListener("pointercancel", () => { swipeFrom = null; });
document.addEventListener("keydown", e => {       // the same with the arrow keys on a PC
  if (gaugeTab && !document.querySelector(".mdl") && !e.target.closest("input,select") && (e.key === "ArrowRight" || e.key === "ArrowLeft")) stepScreen(e.key === "ArrowRight" ? 1 : -1);
});

// Full screen shows only the gauges, the screen dots and a small X. Touching a gauge never brings anything else up.
$("gExit").onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); };
document.addEventListener("fullscreenchange", () => {
  if (document.fullscreenElement === tabGauge && editMode) $("gEdit").onclick();   // Edit is not available in full screen
  setTimeout(layoutFaces, 50);
});
window.addEventListener("resize", () => layoutFaces());

// Phones can blank a canvas (or report a wrong size) while the app is minimised or still starting.
// Each face skips redrawing when "nothing changed", so after any resume we clear that memory,
// re-measure, and measure again a moment later when the browser has settled.
function refreshFaces() {
  tileEls.forEach(t => { t.sig = ""; });
  fitScreen();
  layoutFaces();
  requestAnimationFrame(layoutFaces);
  setTimeout(() => { tileEls.forEach(t => { t.sig = ""; }); fitScreen(); layoutFaces(); }, 300);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshFaces(); });
window.addEventListener("pageshow", refreshFaces);
window.addEventListener("focus", refreshFaces);
window.addEventListener("orientationchange", () => setTimeout(refreshFaces, 200));
window.addEventListener("load", refreshFaces);

let lastFace = 0;
function faceLoop(t) {
  const period = tileEls.length > 4 ? 66 : 45;     // lighter refresh with lots of gauges
  if (gaugeTab && !document.hidden && t - lastFace > period) {
    lastFace = t;
    const o = faceOpts(faceSizePx);
    tileEls.forEach((el, i) => GaugeView.render(tiles[i], el.ctx, el, o));
  }
  requestAnimationFrame(faceLoop);
}

// ---------------- Warnings (top of the Live tab) ----------------
const LOW_WARN = ["OIL P", "FUEL", "BATT"];      // for these, the worst value is the lowest
let warnHist = JSON.parse(localStorage.getItem("warnHist") || "{}");

function recordHistory(list) {
  const now = Date.now();
  list.forEach(w => {
    const v = parseFloat(w.val), h = warnHist[w.name];
    if (!h) { warnHist[w.name] = { unit: w.unit, worst: w.val, first: now, last: now, count: 1, active: true }; return; }
    if (!h.active) { h.count++; h.active = true; }
    h.last = now; h.unit = w.unit;
    const worse = LOW_WARN.includes(w.name) ? v < parseFloat(h.worst) : v > parseFloat(h.worst);
    if (!isNaN(v) && worse) h.worst = w.val;
  });
  for (const k in warnHist) if (!list.find(w => w.name === k)) warnHist[k].active = false;
  localStorage.setItem("warnHist", JSON.stringify(warnHist));
}

function renderDiag() {
  $("warnList").innerHTML = !connected ? `<div class="empty">Connect to the gauge to see warnings.</div>`
    : diagWarns.length ? diagWarns.map(w => `<div class="wl"><span>${w.name}${w.ack ? " (dismissed)" : ""}</span><span class="v">${w.val} ${w.unit}</span></div>`).join("")
    : `<div class="empty">No active warnings.</div>`;
  const keys = Object.keys(warnHist).sort((a, b) => warnHist[b].last - warnHist[a].last);
  const when = t => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  $("histList").innerHTML = keys.length ? keys.map(k => { const h = warnHist[k];
    return `<div class="wl"><span>${k}</span><span class="v">${h.worst} ${h.unit}</span><small>${h.count} time${h.count > 1 ? "s" : ""}, last ${when(h.last)}</small></div>`; }).join("")
    : `<div class="empty">No warnings recorded.</div>`;
}

let warnPollBusy = false, lastWarnMask = -1;
async function pollWarns() {
  if (!connected || warnPollBusy) return;
  if (gaugeStatus.warn === 0 && lastWarnMask === 0) return;   // nothing active and nothing changed
  warnPollBusy = true;
  try {
    const r = await cmd({ cmd: "warns" });
    if (r.ok && Array.isArray(r.warns)) {
      diagWarns = r.warns.map(w => ({ ...w, unit: String(w.unit).replace("*", "°") }));
      recordHistory(diagWarns);
      lastWarnMask = gaugeStatus.warn;
      renderDiag();
    }
  } catch { /* older firmware or busy: try again next time */ }
  warnPollBusy = false;
}
$("ackBtn").onclick = () => cmd({ cmd: "ack" }).then(() => setTimeout(pollWarns, 300)).catch(e => alert(e.message));
$("histClear").onclick = () => { if (confirm("Clear the warning history on this device?")) { warnHist = {}; localStorage.removeItem("warnHist"); renderDiag(); } };

// ---------------- Tabs and start-up ----------------
// The tab bar only shows what the car has (see Prof.fitted); a "+" button appears when something is hidden.
const TABS = [{ id: "gauge", label: "Gauge" }, { id: "keypad", label: "CAN<br>keypad", opt: "keypad" }, { id: "lap", label: "Lap<br>timer", opt: "gps" },
  { id: "logs", label: "Logs" }, { id: "live", label: "Live" }, { id: "settings", label: "Setup" }, { id: "device", label: "Device" }];
let curTab = "gauge";
function selectTab(id) {
  curTab = id;
  document.querySelectorAll("nav button[data-tab]").forEach(x => x.setAttribute("aria-selected", x.dataset.tab === id));
  document.querySelectorAll("main section").forEach(s => s.hidden = s.id !== "tab-" + id);
  gaugeTab = id === "gauge";
  document.body.classList.toggle("gaugeMode", gaugeTab);
  const wasLive = liveTab;
  liveTab = id === "live";
  if (liveTab !== wasLive) subscribe().catch(() => {});
  if (id === "logs") Logs.refresh();
  if (id === "lap") Track.redraw();
  if (id === "settings") Prof.renderBar();
  if (id === "device") Prof.renderDevice();
  if (gaugeTab) setTimeout(layoutFaces, 0);
  if (id === "live") renderDiag();
}
function rebuildNav() {
  const f = Prof.fitted();
  const vis = TABS.filter(t => !t.opt || f[t.opt]);
  const nav = $("nav");
  nav.innerHTML = vis.map(t => `<button role="tab" aria-selected="${t.id === curTab}" data-tab="${t.id}">${t.label}</button>`).join("") +
    (vis.length < TABS.length ? `<button class="plus" type="button" id="navPlus" aria-label="Show hidden tabs">+</button>` : "");
  nav.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => selectTab(b.dataset.tab));
  if ($("navPlus")) $("navPlus").onclick = () => Prof.customise();
  if (!vis.some(t => t.id === curTab)) selectTab("gauge");
  sizeGaugeTab();
}
$("connectBtn").onclick = connectClicked;
$("rate").onchange = () => subscribe().catch(() => {});

$("wizBtn").onclick = () => Prof.wizard();
$("custBtn").onclick = () => Prof.customise();
{ const c = Prof.cached(); if (c) { S = c; try { renderSettings(); } catch {} } }       // Setup works without the gauge, from the copy saved on this device
rebuildNav(); Prof.renderBar(); Prof.renderDevice();
buildPinned();
buildChannelList();
buildKeypad();
setInterval(refreshLive, 100);                  // screen updates 10 times a second
setInterval(() => { if (gaugeStatus.warn !== lastWarnMask || gaugeStatus.warn) pollWarns(); }, 1000);
renderDiag();
buildFaces();
Logs.init();

// Per-device Gauge tab style
$("faceStyle").value = localStorage.getItem("faceStyle") || "dot";
$("faceStyle").onchange = () => { localStorage.setItem("faceStyle", $("faceStyle").value); tileEls.forEach(t => t.sig = ""); };
document.body.classList.add("gaugeMode");
setTimeout(layoutFaces, 50);

// "?" help: every page with explanations gets a ? button at the top that shows them
function addHelpButtons() {
  document.querySelectorAll("main > section").forEach(sec => {
    if (sec.querySelector(":scope > .helpBtn") || !sec.querySelector(".lead:not(.msg)")) return;
    const b = document.createElement("button");
    b.className = "helpBtn"; b.type = "button"; b.textContent = "?"; b.setAttribute("aria-label", "Help for this page");
    b.onclick = () => { sec.classList.toggle("showhelp"); b.setAttribute("aria-expanded", sec.classList.contains("showhelp")); if (sec.id === "tab-gauge") setTimeout(layoutFaces, 0); };
    sec.prepend(b);
  });
}
addHelpButtons();
setInterval(addHelpButtons, 2000);                // sections filled in later (settings, logs) get theirs too

// CAN keypad full screen: big buttons filling the screen, for use in the car
$("kpFull").onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else if ($("tab-keypad").requestFullscreen) $("tab-keypad").requestFullscreen().catch(() => {});
};
document.addEventListener("fullscreenchange", () => { $("kpFull").textContent = document.fullscreenElement === $("tab-keypad") ? "Exit full screen" : "Full screen"; });

// Demo mode: made-up data whenever no gauge is connected
$("demoOn").checked = localStorage.getItem("demoOn") === "1";
const demoCheck = () => { if ($("demoOn").checked && !connected) Demo.start(); else Demo.stop(); };
$("demoOn").onchange = () => { localStorage.setItem("demoOn", $("demoOn").checked ? "1" : "0"); demoCheck(); };
setInterval(demoCheck, 1000);

// GPS fitted (ticked in the wizard) but not working: say so at the top of every page, so a blank lap page is never a mystery
let gpsPollBusy = false;
async function gpsCheck() {
  const bn = $("gpsBanner");
  if (!connected || !Prof.fitted().gps) { bn.hidden = true; return; }
  if (gpsPollBusy) return;
  gpsPollBusy = true;
  try {
    const r = await cmd({ cmd: "gpsget" });
    const g = r.ok ? r.gps : null;
    let msg = "";
    if (g) {
      if (!g.on) msg = "GPS: switched off in the gauge. Open the Setup wizard to switch it on.";
      else if (g.alive === 0) msg = "GPS: no data from the module. Check the wiring.";
      else if (!g.fix) msg = `GPS: searching for satellites${g.sats ? ` (${g.sats})` : ""}…`;
    }
    const was = bn.hidden; bn.hidden = !msg; bn.textContent = msg;
    if (was !== bn.hidden && gaugeTab) setTimeout(layoutFaces, 0);
  } catch { /* busy or older firmware: leave the banner as it was */ }
  gpsPollBusy = false;
}
setInterval(gpsCheck, 4000);
demoCheck();

// Auto-connect: reconnect to the gauge this browser has already paired with
// This browser can't look up paired gauges (Web Bluetooth paired-device lookup is missing): hide the option, Connect still works
if (!navigator.bluetooth || !navigator.bluetooth.getDevices) $("autoConnRow").style.display = "none";
$("autoConn").checked = localStorage.getItem("autoConn") !== "0";
$("autoConn").onchange = () => localStorage.setItem("autoConn", $("autoConn").checked ? "1" : "0");
async function autoConnect() {
  if (!$("autoConn").checked || connected || !navigator.bluetooth || !navigator.bluetooth.getDevices) return;
  try {
    const list = await navigator.bluetooth.getDevices();
    const saved = localStorage.getItem("gaugeId");
    const d = list.find(x => x.id === saved) || list.find(x => /BPD/i.test(x.name || ""));
    if (!d) { setState("Tap Connect to find the gauge", false); return; }   // this browser has no paired gauge yet
    dev = d;
    dev.addEventListener("gattserverdisconnected", onDisconnected);
    setState("Looking for gauge…", false);
    try { await openLink(); return; } catch { /* not in range yet: wait for it to advertise */ }
    setState("Not connected", false);
    if (userDisconnect || dev !== d) return;     // stopped by the user
    if (dev.watchAdvertisements) {
      dev.addEventListener("advertisementreceived", async () => {
        if (connected || linking || userDisconnect || dev !== d) return;
        try { await dev.unwatchAdvertisements?.(); } catch {}
        try { await openLink(); } catch { setState("Not connected", false); }
      }, { once: true });
      await dev.watchAdvertisements();
    }
  } catch { setState("Not connected", false); }
}
autoConnect();
$("startTab").value = localStorage.getItem("startTab") || "gauge";
$("startTab").onchange = () => localStorage.setItem("startTab", $("startTab").value);
{ const t = document.querySelector(`nav button[data-tab="${$("startTab").value}"]`); if (t && $("startTab").value !== "gauge") setTimeout(() => selectTab($("startTab").value), 0); }
Track.render($("gpsBox"));                       // lap timer tab works without the gauge (map, library, import)
setInterval(() => { if (connected && !document.getElementById("tab-logs").hidden) Logs.refresh(); }, 5000);
requestAnimationFrame(faceLoop);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
