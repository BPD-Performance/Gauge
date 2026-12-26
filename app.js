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
let fitZoom = 1, fitW = 0, fitH = 0;
// The phone's keyboard makes the page shorter (interactive-widget in index.html). That is not a new screen size.
const typing = () => { const e = document.activeElement; return e && e.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]),textarea") ? e : null; };
const keyboardUp = () => !!typing() && window.innerWidth === fitW && window.innerHeight < fitH * .8;
function fitScreen() {
  if (keyboardUp()) return;
  fitW = window.innerWidth; fitH = window.innerHeight;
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

// ---------------- Keyboard ----------------
// Keep the box being typed in on screen, between the top bar and the keyboard. The tab bar makes room while typing.
function keepInView() {
  const e = typing(), up = keyboardUp();
  document.body.classList.toggle("kb", up);
  if (!e || !up) return;
  const r = e.getBoundingClientRect(), v = window.visualViewport, end = v ? v.offsetTop + v.height : window.innerHeight;
  const top = e.closest(".mdl") ? 0 : $("msg").getBoundingClientRect().height + document.querySelector("header").getBoundingClientRect().bottom;
  if (r.top - 24 * fitZoom < top || r.bottom + 12 * fitZoom > end) e.scrollIntoView({ block: "center" });      // 24: its label
}
window.addEventListener("resize", () => { keepInView(); setTimeout(keepInView, 350); });
document.addEventListener("focusin", () => setTimeout(keepInView, 50));      // on to the next box with the keyboard already up
document.addEventListener("focusout", () => setTimeout(keepInView, 50));

let dev = null, rxC = null, connected = false, userDisconnect = false, retryMs = 2000;
let S = null;                                   // gauge settings (this phone's copy of the car until the gauge has sent its own)
let gaugeInfo = null;
const frames = {};                              // latest CAN data by ID: {data, t}
const gaugeStatus = { kmh: null, gear: null, held: 0, sim: 0, warn: 0, dyno: 0, log: 0, t: 0 };
let diagWarns = [];                             // active warnings from the gauge (Alerts page)

// ---------------- Command channel ----------------
let lineBuf = "", waiters = [], chain = Promise.resolve();

let lastRx = 0;                                   // when live data (or part of a log) last arrived
function onTx(e) {
  lineBuf += dec.decode(e.target.value);
  let i;
  while ((i = lineBuf.indexOf("\n")) >= 0) {
    const line = lineBuf.slice(0, i).trim();
    lineBuf = lineBuf.slice(i + 1);
    if (!line) continue;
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
  lastRx = now;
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
  } else if (type === 0x03) Logs.onChunk(v);      // part of a log being fetched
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
  if (!isConnected && !busy) hadLink = false;     // really disconnected, not just a dropout
  showLink();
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
const PIN_HINT = "Waiting for the PIN. Swipe down on the gauge, then left until it shows Setup, and type it in when Android asks. No PIN box? Check your notifications.";
const pause = ms => new Promise(r => setTimeout(r, ms));
let endMsg = "";                                  // why the app itself is about to disconnect
let settingsOk = false, hadLink = false;          // settings have arrived on this connection / a connection was up and may come back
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
  const link = linkNo;
  await cmd({ cmd: "time", t: Math.floor(Date.now() / 1000), tz: -new Date().getTimezoneOffset() }).catch(() => {});   // sets the gauge's clock
  await subscribe().catch(() => subscribe()).catch(() => {});
  for (let i = 1; link === linkNo; i++) {
    try { await loadSettings(); return; }
    catch { if (i >= 3) break; await pause(1000); }
  }
  if (link !== linkNo) return;
  endMsg = "Connected, but the gauge's settings did not load. Tap Connect to try again.";
  userDisconnect = true; dev.gatt.disconnect();
}

// The CAN IDs the gauge faces and the keypad use, 10 times a second
const FACE_IDS = [0x360, 0x361, 0x362, 0x368, 0x372, 0x3E0, 0x3E1, 0x3E4, 0x3E9];
async function subscribe() { if (connected) await cmd({ cmd: "sub", ids: FACE_IDS, hz: 10 }); }

function onDisconnected(e) {
  if (e && e.target !== dev) return;              // a gauge we no longer use
  if (linking) { if (rxC && abortLink) abortLink(new Error("the gauge disconnected")); return; }   // openLink reports it
  if (!connected) return;                         // we closed it ourselves after a failed attempt
  clearLink("the gauge disconnected");
  linkMsg(endMsg); endMsg = "";
  diagWarns = []; settingsOk = false;
  setState(userDisconnect ? "Not connected" : "Reconnecting…", false);
  if (!userDisconnect) retryLater();
}

function retryLater() { clearTimeout(retryTimer); retryTimer = setTimeout(tryReconnect, retryMs); }   // never more than one waiting

async function tryReconnect() {
  if (connected || linking || userDisconnect || !dev) return;
  try { await openLink(); }
  catch {
    if (userDisconnect) { setState("Not connected", false); return; }
    retryMs = restart ? 500 : Math.min(retryMs * 1.5, 10000); restart = false; setState("Reconnecting…", false); retryLater();
  }
}

// Android can cut or freeze Bluetooth while the app is minimised. On coming back, reconnect at once instead of
// waiting for the next retry, and check that a link that still looks connected really brings data.
let resumeTimer = 0, restart = false;
async function onResume() {
  clearTimeout(resumeTimer);
  if (document.hidden || userDisconnect || !dev) return;
  if (linking) {                                   // an attempt from while we were away can be stuck for a long time: start a new one
    if (hadLink && abortLink) { restart = true; abortLink(new Error("started again")); }      // never during a first connection, where Android asks for the PIN
    return;
  }
  if (connected) {
    const back = performance.now(), link = linkNo;
    resumeTimer = setTimeout(() => {
      if (document.hidden || !connected || link !== linkNo || lastRx > back) return;
      clearLink("the connection had stopped"); diagWarns = []; settingsOk = false;
      setState("Reconnecting…", false);
      try { dev.gatt.disconnect(); } catch {}
      retryMs = 500; retryLater();
    }, 2000);
    return;
  }
  retryMs = 2000;
  if (hadLink) { tryReconnect(); return; }
  try { await openLink(); } catch { setState("Not connected", false); }   // opened before the gauge was on
}
document.addEventListener("visibilitychange", onResume);

// Stop connecting or reconnecting (tapping the button while it says Connecting)
function stopLinking() {
  userDisconnect = true; clearTimeout(retryTimer);
  if (abortLink) abortLink(new Error("cancelled"));
  setState("Not connected", false);
}

// First time on this phone: Android's own pop-up only says Allow or Pair, so explain the PIN before it appears
if (localStorage.getItem("pairedOk") === null && Cars.active() && Cars.active().lastConnected) localStorage.setItem("pairedOk", "1");   // connected before this version
let pairStepsOpen = false;
async function pairSteps() {
  if (pairStepsOpen) return false;
  pairStepsOpen = true;
  const go = await Cars.modal((box, close) => {
    box.innerHTML = `<h3>First time on this phone</h3>
      <ol class="psteps"><li>Swipe <b>down</b> on the <b>gauge</b>, then <b>left</b> until it shows <b>Setup</b>. There is a 6-digit PIN on it.</li>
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
const findKey = (id, name) => (H.find(c => c.id === id && c.name === name) || {}).key;

// ---------------- Settings tab ----------------
// Every change is sent to the gauge straight away and read back, so what is on screen is what the gauge has.
const PAGES = ["Boost", "Oil", "AFR", "RPM and speed", "Coolant", "Fuel pressure", "Intake air temp", "Monitor", "CAN keypad", "Alerts", "Lap timer", "Face"];
const HIDDEN_PAGES = [10, 11];                    // still in the gauge firmware but not part of this version: always switched off
const KEYPAD_PAGE = 8, ALERTS_PAGE = 9;
const SHIFT_COLOURS = [["Amber", "#FFB000"], ["Red", "#FF3B1F"], ["BPD pink", "#ED008C"], ["Blue", "#2EC4FF"], ["Green", "#7CFF4F"], ["White", "#FFFFFF"]];
const pTo = (k, u) => u == 0 ? k : u == 1 ? k / 100 : k / 6.894757, pFrom = (v, u) => u == 0 ? v : u == 1 ? v * 100 : v * 6.894757;
const tTo = (c, u) => u == 1 ? c * 9 / 5 + 32 : c, tFrom = (v, u) => u == 1 ? (v - 32) * 5 / 9 : v;
// f: setting, label, kind (p pressure, t temperature, l lambda, v one decimal, r whole number)
const WARN = [
  { key: "w_clt", title: "Water hot", f: [["w_clt", "Above", "t"]] },
  { key: "w_op", title: "Low oil pressure", f: [["w_op", "Below", "p"], ["w_op_rpm", "Only above (rpm)", "r"]] },
  { key: "w_ot", title: "Oil hot", f: [["w_ot", "Above", "t"]] },
  { key: "w_bst", title: "Overboost", f: [["w_bst", "Above", "p"]] },
  { key: "w_lean", title: "Lean on boost", f: [["w_lean", "Leaner than (lambda)", "l"], ["w_lean_bst", "Only above boost", "p"]] },
  { key: "w_shift", title: "Shift light and redline", f: [["w_shift", "At (rpm)", "r"]] },
  { key: "w_fd", title: "Low fuel pressure (fuel minus boost)", f: [["w_fd", "Below", "p"]] },
  { key: "w_cp", title: "Coolant pressure high", f: [["w_cp", "Above", "p"]] },
  { key: "w_iat", title: "Intake air hot", f: [["w_iat", "Above", "t"]] },
  { key: "w_bat", title: "Battery low", f: [["w_bat", "Below (V)", "v"]] },
  { key: "w_duty", title: "Injector duty high", f: [["w_duty", "Above (%)", "v"]] }];
const uLbl = (k, s = S) => k == "p" ? PU[s.pu] : k == "t" ? TU[s.tu] : "";
const shown = (v, k, s = S) => k == "p" ? pTo(v, s.pu).toFixed(s.pu == 1 ? 2 : s.pu == 2 ? 1 : 0) : k == "t" ? tTo(v, s.tu).toFixed(0) : k == "l" ? (+v).toFixed(2) : k == "v" ? String(+(+v).toFixed(1)) : String(+(+v).toFixed(3));
// Typed text to the gauge's own units, rounded to what the gauge stores. null = not a usable number.
function metric(text, k, s = S) {
  const t = String(text).trim().replace(",", ".");
  if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(t)) return null;
  const v = parseFloat(t);
  if (!isFinite(v) || (v < 0 && k != "t")) return null;
  if (k == "p") return Math.round(pFrom(v, s.pu) * 10) / 10;
  if (k == "t") return Math.round(tFrom(v, s.tu) * 10) / 10;
  return k == "r" ? Math.round(v) : k == "v" ? Math.round(v * 10) / 10 : Math.round(v * 1000) / 1000;
}
const fld = (id, label, attrs = "") => `<div><label for="${id}">${label}</label><input id="${id}" inputmode="decimal" ${attrs}></div>`;
const sel = (id, label, opts) => `<div><label for="${id}">${label}</label><select id="${id}">${opts.map((o, i) => `<option value="${Array.isArray(o) ? o[0] : i}">${Array.isArray(o) ? o[1] : o}</option>`).join("")}</select></div>`;
const note = t => { $("msg").textContent = t; };

// Send settings, then read them back. The gauge can lose a change if two arrive close together, so they go one at a time
// and are sent once more if they did not stick. Returns the gauge's full settings.
const sameValue = (a, b, k) => Array.isArray(a) ? Array.isArray(b) && a.every((x, i) => b[i] === undefined || x === b[i]) : Math.abs(a - b) <= (k === "w_lean" ? 0.0011 : 0.011);
async function pushSettings(fields) {
  let wrong = [];
  for (const wait of [250, 700]) {
    const r = await cmd({ cmd: "set", ...fields });
    if (!r.ok) throw new Error(r.err || "the gauge refused");
    await pause(wait);
    const g = await cmd({ cmd: "get" });
    if (!g.ok) throw new Error(g.err || "could not check it");
    wrong = Object.keys(fields).filter(k => g.settings[k] !== undefined && !sameValue(fields[k], g.settings[k], k));
    if (!wrong.length) return g.settings;
  }
  throw new Error("the gauge kept its own value");
}

let saveQueue = {}, saveTimer = 0;
function save(fields) {
  Object.assign(S, fields); Object.assign(saveQueue, fields);
  note("Saving…");
  clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 300);
}
let saveRun = null;
function flushSave() {                            // also waited for before switching car, so a change never lands on the wrong car
  clearTimeout(saveTimer);
  return saveRun || (saveRun = sendQueue().finally(() => { saveRun = null; }));
}
async function sendQueue() {
  if (!Object.keys(saveQueue).length) return;
  try {
    while (Object.keys(saveQueue).length) {
      const f = saveQueue; saveQueue = {};
      const got = await pushSettings(f);
      S = Object.assign(got, saveQueue); Cars.store(got);
    }
    note("Saved to the gauge.");
  } catch (e) {
    saveQueue = {};
    await rereadSettings();
    note("Not saved: " + e.message + ".");
  }
}
async function rereadSettings() {                 // put the screen back to what the gauge really has
  if (!connected) return;
  try { const g = await cmd({ cmd: "get" }); if (g.ok) { S = g.settings; Cars.store(S); settingsChanged(); } } catch {}
}
// Something changed that other parts of the app depend on: tabs, pages, units
function settingsChanged() { renderSettings(); buildFaces(); showLink(); }

async function loadSettings() {
  const link = linkNo;
  const r = await cmd({ cmd: "get" });
  if (!r.ok) throw new Error(r.err || "no settings");
  S = r.settings;
  try { await Logs.load(); } catch (e) { if (link !== linkNo) return; }   // the app works without logging
  await Keys.load();
  await Cars.onConnect(gaugeInfo, S);
  if (link !== linkNo) return;
  await Keys.moveOld().catch(() => {});
  settingsOk = hadLink = true;
  settingsChanged();
  tidyGauge();
}
// GPS, lap timer and face are not in this version: switch them off on the gauge too
function tidyGauge() {
  const fix = {};
  if (HIDDEN_PAGES.some(p => S.on[p])) fix.on = S.on.map((v, p) => HIDDEN_PAGES.includes(p) ? 0 : v);
  if (S.spdSrc === 3) fix.spdSrc = 0;
  if (Object.keys(fix).length) save(fix);
}

const openSecs = new Set();                       // sections stay open when the page is redrawn
function renderSettings() {
  if (!S) return;
  const sec = (id, title, html) => `<details class="sec" data-sec="${id}" ${openSecs.has(id) ? "open" : ""}><summary><span>${title}</span><span class="pm" aria-hidden="true"></span></summary><div class="secbody">${html}</div></details>`;
  const tick = (id, label, on) => `<label class="ck2 big"><input type="checkbox" id="${id}" ${on ? "checked" : ""}> ${label}</label>`;
  const num = (k, label, t) => fld(k, label, `data-num="${t}" value="${shown(S[k], t)}"`);
  const tyre = (p, title) => `<p>${title}</p><div class="grid3">${num(p + "w", "Width", "r")}${num(p + "a", "Profile", "r")}${num(p + "r", "Rim (in)", "r")}</div>`;
  const hex = "#" + ((S.shift_rgb === undefined ? 0xFFB000 : S.shift_rgb) >>> 0).toString(16).padStart(6, "0").toUpperCase();
  const colours = SHIFT_COLOURS.some(c => c[1] === hex) ? SHIFT_COLOURS : [...SHIFT_COLOURS, ["Custom", hex]];
  $("settingsBody").innerHTML =
    sec("cars", "My cars", `<div id="carBox"></div>`) +
    sec("pages", "Pages", `<p>Choose what the gauge shows and in what order. Turning off CAN keypad also hides its tab.</p><div id="pagesBox"></div>`) +
    sec("warn", "Warnings", WARN.map(w => `<div class="warnRow">${tick(w.key + "_on", w.title, S[w.key + "_on"])}${S[w.key + "_on"] ? `<div class="grid">${w.f.map(([k, l, t]) => num(k, `${l} ${uLbl(t)}`, t)).join("")}</div>` : ""}</div>`).join("")) +
    sec("disp", "Display", `<div class="grid">${sel("pu", "Pressure", PU)}${sel("tu", "Temperature", TU)}${sel("su", "Speed", SU)}${num("bright", "Gauge brightness (%)", "r")}
        ${sel("tachmax", "Rev counter goes to", [7000, 8000, 9000, 10000].map(v => [v, v]))}${sel("acycle", "Each warning shows for", [[1000, "1 s"], [1500, "1.5 s"], [2000, "2 s"], [3000, "3 s"], [4000, "4 s"], [5000, "5 s"]])}</div>
      ${tick("shift_show", "Flash the shift light", S.shift_show === undefined || S.shift_show)}
      <div class="grid">${sel("shift_rgb", "Shift light colour", colours.map(c => [parseInt(c[1].slice(1), 16), c[0]]))}${sel("faceStyle", "Look on this phone", [["dot", "Dot matrix"], ["clear", "Clear"]])}</div>`) +
    (Logs.supported() ? sec("log", "Logging", Logs.settingsHtml()) : "") +
    sec("adv", "Advanced", `
      <details class="sub" data-sec="gear" ${openSecs.has("gear") ? "open" : ""}><summary>Gearing and tyres</summary><p>Only needed if the speed or gear shown is wrong.</p>
        <div class="grid">${sel("gearSrc", "Gear comes from", ["Worked out from RPM", "The ECU", "Off"])}${sel("spdSrc", "ECU speed comes from", ["Use it as it is", "Gearbox or rear wheels", "Front wheels"])}
        ${sel("numGears", "Gears", [4, 5, 6].map(v => [v, v]))}${num("fd", "Final drive", "l3")}</div>
        <div class="grid3">${Array.from({ length: S.numGears }, (_, i) => num("g" + (i + 1), "Gear " + (i + 1), "l3")).join("")}</div>
        ${tyre("r", "Rear tyres")}${tyre("f", "Front tyres")}${tyre("c", "Tyres the ECU expects")}</details>
      <p>The simulator sends made-up engine data, to test without the car.</p>
      <div class="actions"><button class="btn ghost" id="simBtn" type="button">Start simulator</button><button class="btn ghost" id="fpsBtn" type="button">Show frame rate</button></div>
      <div class="actions"><button class="btn ghost red" id="defaultsBtn" type="button">Reset gauge settings</button></div>
      <p class="sm">${gaugeInfo ? `Firmware ${String(gaugeInfo.fw).replace(/[<&]/g, "")}` : ""}</p>`);

  const box = $("settingsBody");
  box.querySelectorAll("[data-sec]").forEach(d => d.ontoggle = () => { d.open ? openSecs.add(d.dataset.sec) : openSecs.delete(d.dataset.sec); });
  Cars.render($("carBox")); renderPages(); Logs.wireSettings();
  // Numbers: saved when you leave the box. Anything that is not a number puts the old value back.
  box.querySelectorAll("[data-num]").forEach(i => i.onchange = () => {
    const k = i.id, v = metric(i.value, i.dataset.num);
    if (v === null || (k === "bright" && (v < 10 || v > 100)) || (/^[rfc][ar]$/.test(k) && v > 255) || v > 65000) { i.value = shown(S[k], i.dataset.num); note(k === "bright" ? "Not saved: brightness is 10 to 100." : "Not saved: that is not a usable number."); return; }
    i.value = shown(v, i.dataset.num); save({ [k]: v });
  });
  ["pu", "tu", "su", "tachmax", "acycle", "gearSrc", "spdSrc", "numGears", "shift_rgb"].forEach(k => {
    if (S[k] !== undefined) $(k).value = S[k];
    $(k).onchange = () => { save({ [k]: +$(k).value }); if (["pu", "tu", "su", "numGears"].includes(k)) settingsChanged(); };
  });
  WARN.forEach(w => $(w.key + "_on").onchange = e => { save({ [w.key + "_on"]: e.target.checked ? 1 : 0 }); renderSettings(); });
  $("shift_show").onchange = e => save({ shift_show: e.target.checked ? 1 : 0 });
  $("faceStyle").value = localStorage.getItem("faceStyle") || "dot";
  $("faceStyle").onchange = () => { localStorage.setItem("faceStyle", $("faceStyle").value); tileEls.forEach(t => t.sig = ""); };
  $("simBtn").onclick = () => cmd({ cmd: "sim", on: gaugeStatus.sim ? 0 : 1 }).then(r => { if (!r.ok) note(r.err); }, e => note(e.message));
  $("fpsBtn").onclick = () => { const on = $("fpsBtn").dataset.on !== "1"; cmd({ cmd: "fps", on: on ? 1 : 0 }).then(() => { $("fpsBtn").dataset.on = on ? "1" : ""; $("fpsBtn").textContent = on ? "Hide frame rate" : "Show frame rate"; }, e => note(e.message)); };
  $("defaultsBtn").onclick = async () => {
    if (!confirm("Reset every setting on the gauge for this car?")) return;
    try { await flushSave(); const r = await cmd({ cmd: "defaults" }); if (!r.ok) throw new Error(r.err); await pause(1000); await rereadSettings(); tidyGauge(); note("The gauge is back to its defaults."); } catch (e) { note("Not reset: " + e.message + "."); }
  };
}

function renderPages() {
  // Pages that are on come first, in swiping order. Pages that are off sit below and have no arrows, so every tap makes a visible move.
  const own = Keys.supported() ? [KEYPAD_PAGE, ALERTS_PAGE] : [];      // these have their own swipe on the gauge, so no place in the order
  const all = S.order.filter(p => p < PAGES.length && !HIDDEN_PAGES.includes(p) && !own.includes(p)), vis = all.filter(p => S.on[p]), off = all.filter(p => !S.on[p]), hid = S.order.filter(p => !all.includes(p));
  const row = (p, btns) => `<div class="pg"><input type="checkbox" id="pgOn${p}" data-on="${p}" ${S.on[p] ? "checked" : ""}><label for="pgOn${p}">${PAGES[p]}</label>${btns}</div>`;
  $("pagesBox").innerHTML = vis.map((p, i) => row(p, `<button class="mv" type="button" data-mv="${i},-1" ${i == 0 ? "disabled" : ""} aria-label="Move ${PAGES[p]} earlier">↑</button>
    <button class="mv" type="button" data-mv="${i},1" ${i == vis.length - 1 ? "disabled" : ""} aria-label="Move ${PAGES[p]} later">↓</button>`)).join("") +
    (off.length ? `<p class="pgOff">Switched off</p>` + off.map(p => row(p, "")).join("") : "") +
    (own.length ? `<p class="pgOff">Opened by a swipe up or down</p>` + own.map(p => row(p, `<span class="swp">${p === KEYPAD_PAGE ? "Swipe up" : "Swipe down"}</span>`)).join("") : "");
  $("pagesBox").querySelectorAll("[data-on]").forEach(c => c.onchange = () => {
    const p = +c.dataset.on, on = S.on.map((v, k) => HIDDEN_PAGES.includes(k) ? 0 : v); on[p] = c.checked ? 1 : 0;
    if (own.includes(p)) { save({ on }); if (c.checked && p !== KEYPAD_PAGE && !screens.some(s => s.includes(p))) addToScreens(p); renderPages(); buildFaces(); showLink(); return; }
    if (!on.some((v, k) => v && !own.includes(k))) { c.checked = true; note("The gauge needs at least one page."); return; }
    save({ on, order: c.checked ? [...vis, p, ...off.filter(x => x !== p), ...hid] : [...vis.filter(x => x !== p), p, ...off, ...hid] });
    if (c.checked && p !== KEYPAD_PAGE && !screens.some(s => s.includes(p))) addToScreens(p);
    renderPages(); buildFaces(); showLink();
  });
  $("pagesBox").querySelectorAll("[data-mv]").forEach(b => b.onclick = () => { const [i, d] = b.dataset.mv.split(",").map(Number); [vis[i], vis[i + d]] = [vis[i + d], vis[i]]; save({ order: [...vis, ...off, ...hid] }); renderPages(); });
}

// ---------------- Gauge screen tab ----------------
// A grid of gauge faces sized to the screen. Each device keeps its own layout, so a phone
// and a laptop can show different numbers of gauges. The grid works out the column count
// that makes the faces as big as possible, and stops adding once faces would get smaller
// than MIN_FACE (still readable).
const FACE_GAP = 12, MAX_FACE = 900;
const barH = () => document.fullscreenElement === $("tab-gauge") ? 0 : 56;   // edit bar height (50px) + its top margin (6px); not there in full screen
const MIN_FACE = 160;                                            // smallest face we allow (screen px); one more gauge than fit starts a new screen
const SIMPLE_BELOW = 270;                                        // faces smaller than this drop the fine detail
const minFace = () => MIN_FACE;
const faceOpts = size => ({ clear: localStorage.getItem("faceStyle") === "clear", simple: size < SIMPLE_BELOW });
let gaugeTab = true, editMode = false, faceSizePx = 300;
// A "screen" (called a page in the app) is a group of gauges that share the display. Each gauge on it shows one gauge page (Boost, IAT ...).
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
  if (!S || !S.order) return PAGES.map((_, i) => i).filter(p => !HIDDEN_PAGES.includes(p));
  const list = S.order.filter(p => p < PAGES.length && S.on[p] && !HIDDEN_PAGES.includes(p));
  return list.length ? list : [0];
};
const saveTiles = () => {
  localStorage.setItem("gaugeScreens", JSON.stringify(screens));
  localStorage.setItem("gaugeScreenNo", String(curScreen));
  Cars.saveScreens(screens);
};
// Each car remembers its own screens. A new car starts with one gauge per screen, in the gauge's own order.
function loadScreens(list) {
  if (Array.isArray(list) && list.length && list.every(s => Array.isArray(s) && s.length)) screens = JSON.parse(JSON.stringify(list));
  else { const p = allowedPages().filter(x => x !== KEYPAD_PAGE); screens = (p.length ? p : allowedPages()).map(x => [x]); }
  needSplit = false; curScreen = 0; tiles = screens[0]; saveTiles();
}
function addToScreens(p) { screens.push([p]); saveTiles(); }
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
    const size = Math.min((sp.W - (c - 1) * FACE_GAP) / c, (sp.H - (r - 1) * FACE_GAP) / r - barH());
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
  box.setAttribute("aria-label", `Page ${curScreen + 1} of ${n}`);
  box.innerHTML = screens.map((_, i) => `<i class="dot${i === curScreen ? " on" : ""}"></i>`).join("");
  $("gAdd").hidden = $("gAddScreen").hidden = $("gDelScreen").hidden = !editMode;
  $("gDelScreen").disabled = n < 2;
}

// Refit whenever the space for the faces changes: the Edit toolbar, the demo banner, rotation
if (window.ResizeObserver) new ResizeObserver(() => layoutFaces()).observe($("faces"));

function buildFaces() {
  const allowed = allowedPages();
  screens = screens.map(s => s.filter(t => allowed.includes(t))).filter(s => s.length);     // a page that is switched off leaves the screens too
  if (!screens.length) screens = [[allowed[0]]];
  curScreen = Math.min(curScreen, screens.length - 1);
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
    ed.querySelector("button").onclick = () => { if (tiles.length > 1) { tiles.splice(i, 1); saveTiles(); buildFaces(); } };   // use "Remove page" to drop the last gauge of a screen
    wrap.appendChild(ed);
    $("faces").appendChild(wrap);
    const el = { wrap, cv, ctx: cv.getContext("2d") };
    tileEls.push(el);
    attachFaceInput(cv, i);
  });
  layoutFaces();
}

function attachFaceInput(cv, i) {                 // hold 0.6 s = keypad button, hold 2 s = reset peak. Swipes are handled for the whole tab below
  let x0 = 0, y0 = 0, holdTimer = null, held = false, moved = false;
  const stop = () => { clearTimeout(holdTimer); GaugeView.holdSpot(-1); };
  const pt = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * 480 / r.width, (e.clientY - r.top) * 480 / r.height]; };
  const TAP = 15;                                 // more movement than this is not a tap or a hold
  cv.addEventListener("touchstart", e => { if (e.cancelable) e.preventDefault(); }, { passive: false });   // no Android long-press vibration: it comes before the hold is done
  cv.onpointerdown = e => {
    [x0, y0] = pt(e); held = false; moved = !e.isPrimary || !!e.button;
    stop();
    if (moved) return;
    const spot = tiles[i] === KEYPAD_PAGE ? GaugeView.spotAt(x0, y0) : -1;
    if (tiles[i] !== KEYPAD_PAGE) holdTimer = setTimeout(() => { held = true; GaugeView.resetPeak(tiles[i]); }, 2000);
    else if (spot >= 0 && Keys.spotReady(spot)) {
      GaugeView.holdSpot(spot);
      holdTimer = setTimeout(() => { held = true; GaugeView.fireSpot(spot); Keys.pressSpot(spot); }, Keys.HOLD_MS);
    }
  };
  cv.onpointermove = e => {
    if (moved) return;
    const [x, y] = pt(e);
    if (Math.abs(x - x0) >= TAP || Math.abs(y - y0) >= TAP) { moved = true; stop(); }
  };
  cv.onpointerup = cv.onpointerleave = cv.onpointercancel = stop;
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
  if (!confirm(`Remove page ${curScreen + 1} and its ${tiles.length} gauge${tiles.length > 1 ? "s" : ""}?`)) return;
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
  const n = screens.length, keys = () => tiles.includes(KEYPAD_PAGE);
  if (!keys() || !Keys.turn(d)) {                  // the keypad's own pages come one after another, then the next screen
    if (n < 2 && !keys()) return;
    if (n > 1) goScreen((curScreen + d + n) % n);
    if (keys()) Keys.enter(d);
  }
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

// ---------------- Warnings (Alerts page) ----------------
let warnPollBusy = false, lastWarnMask = -1;
async function pollWarns() {
  if (!connected || warnPollBusy) return;
  if (gaugeStatus.warn === 0 && lastWarnMask === 0) return;   // nothing active and nothing changed
  warnPollBusy = true;
  try {
    const r = await cmd({ cmd: "warns" });
    if (r.ok && Array.isArray(r.warns)) {
      diagWarns = r.warns.map(w => ({ ...w, unit: String(w.unit).replace("*", "°") }));
      lastWarnMask = gaugeStatus.warn;
    }
  } catch { /* busy: try again next time */ }
  warnPollBusy = false;
}

// ---------------- Tabs ----------------
// What is on screen follows the Bluetooth link:
//   off  = not connected: the start screen with one Connect button (or the demo)
//   lost = the link dropped and the app is reconnecting: Keypad and Settings stay in place but are greyed out
//   on   = connected and the gauge's settings have arrived: everything this car uses
let curTab = "gauge";
const linkState = () => connected && settingsOk ? "on" : hadLink ? "lost" : "off";
const keypadOn = () => !!(S && S.on && S.on[KEYPAD_PAGE]);

function showLink() {
  const st = linkState();
  const tabs = [["gauge", "Gauges"], ...(st === "off" ? [] : [...(keypadOn() ? [["keypad", "Keypad"]] : []), ...(Logs.on() ? [["logs", "Logs"]] : []), ["settings", "Settings"]])];
  if (st !== "off" || Demo.running) Logs.offline = false;
  if (Logs.offline) { tabs.length = 0; tabs.push(["logs", "Logs"]); curTab = "logs"; }      // looking at saved logs without the gauge
  if (!tabs.some(t => t[0] === curTab)) curTab = "gauge";
  const start = st === "off" && !Demo.running && !Logs.offline;
  $("start").hidden = !start;
  $("savedBtn").hidden = !Logs.saved || connected;
  $("logHome").hidden = !Logs.offline;
  $("connectBtn").hidden = start;                 // the big button does the job there
  const busy = $("connectBtn").classList.contains("connecting"), b = $("startBtn");
  b.classList.toggle("connecting", busy);
  b.textContent = connected ? "Loading" : busy ? "Connecting" : "Connect";
  b.disabled = connected;
  $("startTxt").textContent = connected ? "Reading the gauge's settings." : busy ? "Tap again to stop." : "Turn the gauge on and stay close to it.";
  $("demoBtn").hidden = busy || connected;
  const nav = $("nav");
  nav.hidden = tabs.length < 2;
  nav.innerHTML = tabs.map(([id, label]) => `<button role="tab" type="button" data-tab="${id}" aria-selected="${id === curTab}" ${st === "lost" && id !== "gauge" && id !== "logs" ? "disabled" : ""}>${label}</button>`).join("");
  nav.querySelectorAll("[data-tab]").forEach(x => x.onclick = () => { curTab = x.dataset.tab; showLink(); window.scrollTo(0, 0); if (curTab === "logs") Logs.refresh(); });
  ["gauge", "keypad", "logs", "settings"].forEach(id => { $("tab-" + id).hidden = start || id !== curTab; $("tab-" + id).inert = st === "lost" && id !== "gauge" && id !== "logs"; });
  gaugeTab = !start && curTab === "gauge";
  document.body.classList.toggle("gaugeMode", gaugeTab);
  $("carLine").textContent = (Cars.active() || {}).name || "";
  if (curTab !== "keypad") Keys.stopEdit();
  if (gaugeTab) layoutFaces();
}

// Short message that also shows in full screen
let toastTimer = 0;
function say(text) {
  let t = $("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; t.setAttribute("role", "status"); }
  (document.fullscreenElement || document.body).appendChild(t);
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2500);
}

function refreshScreen() {
  // The Gauges tab always says when its numbers are not from the car
  const src = Demo.running ? "DEMO: made-up numbers. Tap to leave" : connected && gaugeStatus.sim ? "SIMULATOR: made-up numbers" : "";
  if ($("srcBanner").textContent !== src) { $("srcBanner").textContent = src; $("srcBanner").hidden = !src; }
  if ($("simBtn")) $("simBtn").textContent = gaugeStatus.sim ? "Stop simulator" : "Start simulator";
  Keys.refresh(); Logs.tickState();
}

// ---------------- Start-up ----------------
$("connectBtn").onclick = $("startBtn").onclick = connectClicked;
$("demoBtn").onclick = () => { Demo.start(); buildFaces(); showLink(); };
$("savedBtn").onclick = () => { Logs.offline = true; showLink(); Logs.refresh(); };
$("logHome").onclick = () => { Logs.close(); Logs.offline = false; curTab = "gauge"; showLink(); };
$("gMark").onclick = Logs.mark;
Logs.loadSaved().then(showLink);
$("srcBanner").onclick = () => { if (Demo.running && !document.fullscreenElement) { Demo.stop(); showLink(); } };
if (Cars.active()) { S = JSON.parse(JSON.stringify(Cars.active().settings || null)); if (!Cars.active().screens) Cars.saveScreens(screens); }   // keep the layout made before cars had their own
Keys.start();
buildFaces();
showLink();
setInterval(refreshScreen, 100);                  // 10 times a second
setInterval(() => { if (gaugeStatus.warn !== lastWarnMask || gaugeStatus.warn) pollWarns(); }, 1000);

// CAN keypad full screen: big buttons filling the screen, for use in the car
$("kpFull").onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else if ($("tab-keypad").requestFullscreen) $("tab-keypad").requestFullscreen().catch(() => {});
};
document.addEventListener("fullscreenchange", () => { $("kpFull").textContent = document.fullscreenElement === $("tab-keypad") ? "Exit full screen" : "Full screen"; });

// Connect by itself to the gauge this phone has already paired with
async function autoConnect() {
  if (connected || !navigator.bluetooth || !navigator.bluetooth.getDevices) return;
  try {
    const list = await navigator.bluetooth.getDevices();
    const saved = localStorage.getItem("gaugeId");
    const d = list.find(x => x.id === saved) || list.find(x => /BPD/i.test(x.name || ""));
    if (!d || dev) return;                         // no paired gauge yet, or the person was quicker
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
requestAnimationFrame(faceLoop);
if ("serviceWorker" in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {   // a new version is ready: show it now if nothing is going on, otherwise next time
    if (had && linkState() === "off" && !connected && !linking && !Demo.running && !document.querySelector(".mdl")) location.reload();
  });
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
