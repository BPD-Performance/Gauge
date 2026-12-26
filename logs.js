"use strict";
// Logs. The gauge records to its SD card; the app fetches what you want to look at over Bluetooth and keeps a copy on the phone.
// A "moment" is a warning (or a mark) in a log: only the seconds around it are fetched, so it opens quickly.
// File format and moments: see Data_Log.h in the gauge code.

const Logs = (() => {
  // Channels: same order and scaling as the gauge
  const CH = [
    { n: "RPM", s: 1, k: "n", u: "rpm", c: "#FFB000" },        { n: "Boost", s: 10, k: "p", c: "#ED008C" },
    { n: "Target boost", s: 10, k: "p", c: "#FF7FC8" },        { n: "Lambda", s: 1000, k: "l", c: "#2EC4FF" },
    { n: "Target lambda", s: 1000, k: "l", c: "#9BE7FF" },     { n: "Ethanol", s: 10, k: "n", u: "%", c: "#D4FF3A" },
    { n: "Oil pressure", s: 10, k: "p", c: "#7CFF4F" },        { n: "Oil temp", s: 10, k: "t", c: "#2EF0C0" },
    { n: "Coolant temp", s: 10, k: "t", c: "#E8E8E8" },        { n: "Coolant pressure", s: 10, k: "p", c: "#A0A0A0" },
    { n: "Fuel pressure", s: 10, k: "p", c: "#B98CFF" },       { n: "Injector duty", s: 10, k: "n", u: "%", c: "#FFD86B" },
    { n: "Intake air temp", s: 10, k: "t", c: "#FF7A1F" },     { n: "Battery", s: 100, k: "n", u: "V", c: "#C9A0FF" },
    { n: "Throttle", s: 10, k: "n", u: "%", c: "#00E5FF" },    { n: "Speed", s: 10, k: "s", c: "#FFB38A" },
    { n: "Gear", s: 1, k: "g", u: "", c: "#A6FF8F" },          { n: "Ignition angle", s: 10, k: "n", u: "°", c: "#F2A0FF" }];
  // Warnings by bit: name, the channel its worst value belongs to, and the lines to show first
  const WARNS = [["Low oil pressure", 6, [6, 0, 7]], ["Water hot", 8, [8, 0, 15]], ["Lean on boost", 3, [3, 4, 1, 0]], ["Overboost", 1, [1, 2, 0, 14]], ["Oil hot", 7, [7, 6, 0]],
    ["Coolant pressure high", 9, [9, 8, 0]], ["Low fuel pressure", 10, [10, 1, 0]], ["Intake air hot", 12, [12, 1, 0]], ["Battery low", 13, [13, 0]], ["Injector duty high", 11, [11, 1, 0]]];
  const MARK = 15, NUM = 18, HDR = 32, NONE = -32768, OFF = 3, ALL = (1 << NUM) - 1, GPS = 1 << 18;
  const GROUPS = [["Boost and throttle", [1, 2, 14]], ["Mixture and fuel", [3, 4, 5, 10, 11]], ["Oil", [6, 7]], ["Temperatures and coolant pressure", [8, 9, 12]], ["Speed and gear", [15, 16]], ["Ignition and battery", [13, 17]]];
  const AUTO = { mode: 2, st_rpm_on: 1, st_rpm: 400, st_spd_on: 0, st_tps_on: 0, st_bst_on: 0, sp_eng_on: 1, sp_eng: 10, sp_still_on: 0, pre: 5, split: 20, full: 1 };   // follows the engine
  const BEFORE = 10, AFTER = 20;                   // seconds fetched around a moment
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const bits = list => list.reduce((m, i) => m | (1 << i), 0);

  function show(ch, v) {                           // real value -> what to display, in the units of the gauge
    if (v === null || v === undefined || isNaN(v)) return ["--", ""];
    const { pu, tu, su } = units(), c = CH[ch];
    switch (c.k) {
      case "p": return [pTo(v, pu).toFixed(pu == 1 ? 2 : pu == 2 ? 1 : 0), PU[pu]];
      case "t": return [tTo(v, tu).toFixed(0), TU[tu]];
      case "s": return [(su == 1 ? v / 1.609344 : v).toFixed(0), SU[su]];
      case "l": return [v.toFixed(2), "λ"];
      case "g": return [v < 0 ? "R" : v === 0 ? "N" : String(v), ""];
      default:  return [v.toFixed(c.s >= 10 ? 1 : 0), c.u];
    }
  }

  // ---------- kept on this phone ----------
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open("bpdlogs", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files", { keyPath: "n" });
    r.onsuccess = () => res(r.result); r.onerror = () => { dbp = null; rej(r.error); };
  }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction("files", mode), r = fn(t.objectStore("files"));
    t.oncomplete = () => res(r.result); t.onerror = t.onabort = () => rej(t.error || new Error("no space on this phone")); }); };
  let saved = [];
  const loadSaved = async () => { saved = await tx("readonly", s => s.getAll()).catch(() => []); };
  const keep = async rec => { try { await tx("readwrite", s => s.put(rec)); } catch { say("Could not keep a copy on this phone."); } await loadSaved(); };

  // ---------- reading a log ----------
  const rowSize = mask => { let n = 0; for (let i = 0; i < NUM; i++) if (mask & (1 << i)) n++; return 6 + n * 2 + (mask & GPS ? 12 : 0); };
  function parse(rec) {
    const buf = rec.buf, v = new DataView(buf);
    if (buf.byteLength < HDR || String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== "BPDL") throw new Error("this is not a BPD log");
    const mask = v.getUint32(12, true), rs = rowSize(mask), rows = Math.floor((buf.byteLength - HDR) / rs), ids = [];
    if (!rows) throw new Error("this log is empty");
    for (let i = 0; i < NUM; i++) if (mask & (1 << i)) ids.push(i);
    const zero = rec.m ? rec.m.t / 1000 : 0;       // in a moment, 0 is when it happened
    const t = new Float32Array(rows), w = new Uint16Array(rows), data = {}, marks = [];
    ids.forEach(id => data[id] = new Float32Array(rows));
    for (let r = 0, o = HDR; r < rows; r++, o += rs) {
      t[r] = v.getUint32(o, true) / 1000 - zero;
      ids.forEach((id, j) => { const x = v.getInt16(o + 4 + j * 2, true); data[id][r] = x === NONE ? NaN : x / CH[id].s; });
      w[r] = v.getUint16(o + rs - 2, true);
      if (r && (w[r] & ~w[r - 1])) marks.push(r);
    }
    return { rec, ids, rows, t, w, data, marks, a: t[0], b: t[rows - 1], sim: !!(v.getUint8(20) & 1) };
  }

  // ---------- fetching over Bluetooth ----------
  // Bluetooth can drop packets, so every byte is ticked off as it arrives and anything missing is asked for again.
  let dl = null, stopDl = false;
  function onChunk(v) {                            // live packet type 0x03
    if (!dl) return;
    const o = v.getUint32(2, true) - dl.base, n = v.byteLength - 6;
    if (o < 0 || o + n > dl.buf.length) return;
    dl.buf.set(new Uint8Array(v.buffer, v.byteOffset + 6, n), o); dl.got.fill(1, o, o + n);
  }
  async function ask(name, o, len) {               // one request; how many bytes the gauge says it sent, null = no answer
    try {
      const r = await cmd({ cmd: "rd", n: name, o: dl.base + o, l: len });
      if (!r.ok) throw new Error(r.err || "could not read the card");
      await pause(60);                             // let the last packets land
      return r.l;
    } catch (e) { if (e.message === "no reply") return null; throw e; }
  }
  function hole(o, end) { while (o < end && dl.got[o]) o++; if (o >= end) return null; let e = o; while (e < end && !dl.got[e]) e++; return [o, e - o]; }
  async function grab(name, base, len, progress) {
    if (dl) throw new Error("something is already loading");
    dl = { base, buf: new Uint8Array(len), got: new Uint8Array(len) }; stopDl = false;
    let end = len;
    try {
      for (let o = 0; o < end; o += 4096) {
        const want = Math.min(4096, end - o);
        let part = o + want;
        const cut = (from, asked, sent) => { if (sent !== null && sent < asked) { end = Math.min(end, from + sent); part = Math.min(part, end); } };   // the file ends here
        cut(o, want, await ask(name, o, want));
        for (let tries = 0, h; (h = hole(o, part)); tries++) {
          if (stopDl) throw new Error("stopped");
          if (tries >= 12) throw new Error("Bluetooth kept dropping out. Move closer to the gauge");
          cut(h[0], h[1], await ask(name, h[0], h[1]));
        }
        if (stopDl) throw new Error("stopped");
        if (progress) progress(Math.min(1, part / len));
      }
      return dl.buf.slice(0, end);
    } finally { dl = null; }
  }

  // ---------- what the gauge has ----------
  let status = null, files = [], more = false, moments = [], loadedAt = 0, reading = false, offline = false;
  const supported = () => !!(gaugeInfo && gaugeInfo.log);
  const on = () => !!(supported() && status && status.cfg.mode !== OFF);
  const recording = () => connected && !!(gaugeStatus.log & 2);
  async function load() {                          // on connecting: is logging on?
    status = null; files = []; moments = []; more = false;
    if (!supported()) return;
    await loadStatus();
  }
  async function loadStatus() { const r = await cmd({ cmd: "logget" }); if (!r.ok) throw new Error(r.err || "no logging settings"); status = r.log; loadedAt = performance.now(); }
  async function apply(fields) {                   // change the logging settings, then check the gauge has them
    const r = await cmd({ cmd: "logset", ...fields });
    if (!r.ok) throw new Error(r.err || "the gauge refused");
    await loadStatus();
    if (Object.keys(fields).some(k => status.cfg[k] !== undefined && Math.abs(status.cfg[k] - fields[k]) > 0.06)) throw new Error("the gauge kept its own value");
  }
  const logNo = n => { const m = /L(\d+)\.BPL$/.exec(n); return m ? +m[1] : 0; };

  let msg = "";
  const tell = t => { msg = t; const e = $("logMsg"); if (e) e.textContent = t; };
  async function refresh() {
    await loadSaved();
    if (connected && on() && !reading && !dl) {
      reading = true; if (!files.length) tell("Reading the card…"); 
      try {
        await loadStatus();
        const m = await cmd({ cmd: "mls" }); if (!m.ok) throw new Error(m.err);
        const l = await cmd({ cmd: "ls" }); if (!l.ok) throw new Error(l.err);
        files = l.files; more = !!l.more;
        moments = m.moments.map(([no, t, dur, worst, type, fl]) => ({ no, t, dur, worst, type, sim: fl & 1 }));
        tell("");
      } catch (e) { tell("Could not read the card: " + e.message + "."); }
      reading = false;
    }
    render();
  }
  async function older() {
    try { const l = await cmd({ cmd: "ls", b: Math.min(...files.map(f => logNo(f.n))) }); if (!l.ok) throw new Error(l.err); files = files.concat(l.files); more = !!l.more; } catch (e) { tell("Could not read the card: " + e.message + "."); }
    render();
  }

  // ---------- the Logs tab ----------
  const size = b => b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1e3)) + " KB";
  const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const when = (sec, else_) => sec ? new Date(sec * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : else_;
  const title = m => m.type === MARK ? "Marked by you" : (WARNS[m.type] || ["Warning"])[0];
  function worst(m) {
    if (!WARNS[m.type] || m.worst === NONE) return "";
    const c = WARNS[m.type][1], [v, u] = show(c, m.worst / CH[c].s);
    return `${m.type === 6 ? "fuel minus boost " : ""}${v} ${u}`;
  }
  const lasted = m => m.dur >= 5 ? `for ${m.dur >= 600 ? mmss(m.dur / 10) : (m.dur / 10).toFixed(1) + " s"}` : "";
  const line = a => a.filter(Boolean).map(esc).join(", ");
  const clipKey = (f, m) => `clip ${f.t0} ${m.no} ${m.t}`;
  const secsOf = f => Math.max(0, (f.size - HDR) / rowSize(f.ch) / (f.rate || 20));
  const list = (html, empty) => html ? `<div class="list">${html}</div>` : `<div class="empty">${empty}</div>`;
  const row = (attr, a, b, btns) => `<div class="lr"><button class="lopen" type="button" ${attr}><b>${a}</b><span>${b}</span></button>${btns}</div>`;
  const openBox = new Set();

  function render() {
    const box = $("logBody");
    if (!box || view) return;
    const byNo = {}; files.forEach(f => byNo[logNo(f.n)] = f);
    const mine = moments.filter(m => byNo[m.no]), has = new Set(saved.map(s => s.n)), st = status && status.st, live = connected && on();
    const sub = (id, name, html) => `<details class="sec" data-lbox="${id}" ${openBox.has(id) ? "open" : ""}><summary><span>${name}</span><span class="pm" aria-hidden="true"></span></summary><div class="secbody">${html}</div></details>`;
    box.innerHTML = (live && !st.sd ? `<div class="empty">There is no SD card in the gauge. Logs are kept on the card.</div>` : "") +
      (live && st.sd ? `<div class="recRow"><span id="recTxt"></span><button class="btn pink" id="lgMark" type="button">Mark</button><button class="btn ghost" id="lgRec" type="button"></button></div>
        <h2>Moments</h2>` + list(mine.map((m, i) => { const f = byNo[m.no]; return row(`data-mo="${i}"`, title(m), line([when(f.t0 && f.t0 + m.t / 1000, `${mmss(m.t / 1000)} into log ${m.no}`), worst(m), lasted(m), has.has(clipKey(f, m)) && "on this phone", m.sim && "simulator"]), ""); }).join(""),
          "Nothing yet. A warning while recording shows up here. Tap Mark when something feels odd.") : "") +
      `<p id="logMsg" role="status">${esc(msg)}</p>` +
      (live && st.sd ? sub("full", "Full logs", `<p>${size(st.used)} used of ${size(st.total)} on the card. When it is full, the oldest log is deleted.</p>` +
        list(files.map((f, i) => row(`data-fi="${i}"`, when(f.t0, "Log " + logNo(f.n)), line([mmss(secsOf(f)), size(f.size), f.open && "recording now", has.has(f.n) && "on this phone", f.sim && "simulator"]), f.open ? "" : `<button class="btn ghost red" type="button" data-fd="${i}">Delete</button>`)).join(""), "No logs on the card.") +
        `<div class="actions">${more ? `<button class="btn ghost" id="lgOlder" type="button">Show older</button>` : ""}<button class="btn ghost" id="lgRefresh" type="button">Refresh</button>${files.length ? `<button class="btn ghost red" id="lgDelAll" type="button">Delete all</button>` : ""}</div>`) : "") +
      (live ? sub("saved", "Saved on this phone", savedHtml()) : `<h2>Saved on this phone</h2>${savedHtml()}`);
    box.querySelectorAll("[data-lbox]").forEach(d => d.ontoggle = () => d.open ? openBox.add(d.dataset.lbox) : openBox.delete(d.dataset.lbox));
    const wire = (attr, fn) => box.querySelectorAll(`[data-${attr}]`).forEach(b => b.onclick = () => fn(+b.dataset[attr]));
    wire("mo", i => openMoment(mine[i], byNo[mine[i].no]));
    wire("fi", i => openFull(files[i]));
    wire("fd", async i => { if (!confirm(`Delete this log from the card?`)) return; await tryCmd({ cmd: "rm", n: files[i].n }); refresh(); });
    wire("sa", i => view_(sortedSaved()[i]));
    wire("sd", async i => { if (!confirm("Delete this from the phone?")) return; await tx("readwrite", s => s.delete(sortedSaved()[i].n)).catch(() => {}); await loadSaved(); render(); showLink(); });
    if ($("lgMark")) { $("lgMark").onclick = mark; $("lgRec").onclick = async () => { await tryCmd({ cmd: "log", on: recording() ? 0 : 1 }); setTimeout(refresh, 1200); }; }
    if ($("lgOlder")) $("lgOlder").onclick = older;
    if ($("lgRefresh")) $("lgRefresh").onclick = refresh;
    if ($("lgDelAll")) $("lgDelAll").onclick = async () => { if (!confirm("Delete every log and moment from the card? Copies on this phone stay.")) return; await tryCmd({ cmd: "rmall" }); refresh(); };
    tickState();
  }
  const tryCmd = async c => { try { const r = await cmd(c); if (!r.ok) throw new Error(r.err); return true; } catch (e) { say(e.message); return false; } };
  const sortedSaved = () => saved.slice().sort((a, b) => (b.at || b.t0 || 0) - (a.at || a.t0 || 0));
  const savedHtml = () => list(sortedSaved().map((s, i) => row(`data-sa="${i}"`, s.m ? title(s.m) : "Full log", line([when(s.at || s.t0, "Time not known"), s.m && worst(s.m), size(s.buf.byteLength)]), `<button class="btn ghost red" type="button" data-sd="${i}">Delete</button>`)).join(""), "Anything you open is kept here, so you can look at it again without the gauge.");
  async function mark() { if (await tryCmd({ cmd: "mark" })) { say("Marked"); if (curTab === "logs") setTimeout(refresh, 1200); } }
  function tickState() {                           // 10 times a second
    const rec = recording(), g = $("gMark");
    if (g && g.hidden === rec) { g.hidden = !rec; if (gaugeTab) layoutFaces(); }
    if (!$("recTxt") || !status) return;
    const t = rec ? "Recording" : status.cfg.mode === 0 ? "Not recording" : "Starts with the engine", b = rec ? "Stop" : "Start";
    if ($("recTxt").textContent !== t) $("recTxt").textContent = t;
    if ($("lgRec").textContent !== b) $("lgRec").textContent = b;
    $("recTxt").classList.toggle("rec", rec); $("lgMark").disabled = !rec;
  }

  // ---------- opening ----------
  async function openMoment(m, f) {
    const key = clipKey(f, m), have = saved.find(s => s.n === key);
    if (have) return view_(have);
    if (dl) return;
    tell("Loading…");
    try {
      const rs = rowSize(f.ch), t = m.t / 1000, len = Math.min(60, m.dur / 10);
      const r0 = Math.max(0, Math.floor((t - BEFORE) * f.rate)), want = Math.ceil((t + len + AFTER) * f.rate) - r0;
      const h = await grab(f.n, 0, HDR), rows = await grab(f.n, HDR + r0 * rs, want * rs, p => tell(`Loading ${Math.round(p * 100)}%`));
      const n = Math.floor(rows.length / rs);
      if (h.length < HDR || n < 2 || (r0 + n) / f.rate <= t) throw new Error("the gauge has not finished writing it. Try again in a few seconds");
      const buf = new Uint8Array(HDR + n * rs); buf.set(h); buf.set(rows.subarray(0, n * rs), HDR);
      const rec = { n: key, m, t0: f.t0, at: f.t0 ? f.t0 + t : 0, buf: buf.buffer };
      if (!f.open || n >= want) await keep(rec);   // still happening: show it, but fetch the rest next time
      tell(""); view_(rec);
    } catch (e) { tell("Could not open it: " + e.message + "."); }
  }
  async function openFull(f) {
    const have = saved.find(s => s.n === f.n && s.t0 === f.t0 && s.size === f.size);
    if (have) return view_(have);
    if (dl) return;
    try {
      const b = await grab(f.n, 0, f.size, p => { tell(`Loading ${Math.round(p * 100)}%. Tap here to stop.`); if ($("logMsg")) $("logMsg").onclick = () => { stopDl = true; }; });
      const rec = { n: f.n, t0: f.t0, size: f.size, buf: b.buffer };
      if (!f.open) await keep(rec);
      tell(""); view_(rec);
    } catch (e) { tell(e.message === "stopped" ? "Stopped." : "Could not open it: " + e.message + "."); }
  }

  // ---------- viewer ----------
  let view = null, cur = 0, v0 = 0, v1 = 1, lanes = true, playing = false, lastT = 0, picked = [];
  const src = GaugeView.makeSource(), face = {};   // the replay has its own data, so it never mixes with the live gauge
  function view_(rec) {
    let L; try { L = parse(rec); } catch (e) { tell("Could not open it: " + e.message + "."); return; }
    view = L; v0 = L.a; v1 = Math.max(L.b, L.a + 1); cur = rec.m ? Math.max(L.a, 0) : L.a;
    const first = rec.m && WARNS[rec.m.type] ? WARNS[rec.m.type][2] : [1, 0, 3, 14];
    picked = first.filter(id => L.ids.includes(id)); if (!picked.length) picked = L.ids.slice(0, 3);
    const run = ch => { const a = L.data[ch]; let m = NaN; return a && a.map(v => { if (!isNaN(v) && !(m >= v)) m = v; return m; }); };
    L.pkB = run(1); L.pkI = run(12);
    const pages = allowedPages().filter(p => p !== KEYPAD_PAGE && p !== 9), like = { 0: 1, 1: 4, 2: 2, 3: 0, 4: 1, 6: 5, 7: 6 }[rec.m ? rec.m.type : -1];
    $("logBody").hidden = true; $("logView").hidden = false;
    $("logView").innerHTML = `<div class="actions"><button class="btn ghost" id="vBack" type="button">Back</button><button class="btn ghost" id="vCsv" type="button">Save as spreadsheet</button></div>
      <h3 class="vT">${esc(rec.m ? title(rec.m) : "Full log")}</h3><p>${line([when(rec.at || rec.t0, "Time not known"), rec.m && worst(rec.m), rec.m && lasted(rec.m), L.sim && "simulator, not real data"])}</p>
      <div id="vRead"></div><canvas id="vCv" aria-label="Graph of the log"></canvas>
      <div class="vbar"><button class="btn" id="vPlay" type="button">Play</button><button class="btn ghost" id="vOut" type="button" aria-label="Zoom out">-</button><button class="btn ghost" id="vIn" type="button" aria-label="Zoom in">+</button><button class="btn ghost" id="vLanes" type="button">Overlap</button><span id="vTime"></span></div>
      <p>Drag to move the line, pinch to zoom. Red marks are warnings.</p>
      <details class="sec"><summary><span>Lines to show</span><span class="pm" aria-hidden="true"></span></summary><div class="secbody">${L.ids.map(id => `<label class="ck2 big"><input type="checkbox" data-ln="${id}" ${picked.includes(id) ? "checked" : ""}> <span style="color:${CH[id].c}">${CH[id].n}</span></label>`).join("")}</div></details>
      <select id="vPage" aria-label="Gauge page">${pages.map(p => `<option value="${p}">${PAGES[p]}</option>`).join("")}</select><canvas class="face" id="vFace" width="480" height="480" aria-label="The gauge at this moment in the log"></canvas>`;
    if (pages.includes(like)) $("vPage").value = like;
    $("vPage").onchange = draw;
    $("vBack").onclick = close; $("vCsv").onclick = () => csv(L);
    $("vPlay").onclick = () => play(!playing);
    $("vLanes").onclick = () => { lanes = !lanes; $("vLanes").textContent = lanes ? "Overlap" : "Separate"; draw(); };
    $("vLanes").textContent = lanes ? "Overlap" : "Separate";
    $("logView").querySelectorAll("[data-ln]").forEach(c => c.onchange = () => { const id = +c.dataset.ln; picked = c.checked ? [...picked, id] : picked.filter(x => x !== id); draw(); });
    touch(); face.sig = ""; window.scrollTo(0, 0); draw();
  }
  function close() { play(false); view = null; if ($("logView")) { $("logView").hidden = true; $("logView").innerHTML = ""; $("logBody").hidden = false; } render(); }

  const at = t => { let lo = 0, hi = view.rows - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (view.t[m] < t) lo = m + 1; else hi = m; } return lo; };
  const clock = t => view.rec.m ? `${t > 0 ? "+" : t < 0 ? "-" : ""}${Math.abs(t).toFixed(1)} s` : `${mmss(t)}.${Math.floor(t * 10 % 10)}`;
  function draw() {
    const L = view, c = $("vCv");
    if (!L || !c || !c.clientWidth) return;
    const q = (window.devicePixelRatio || 1) * fitZoom, W = Math.round(c.clientWidth * q), H = Math.round(c.clientHeight * q);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const x = c.getContext("2d"), gh = H - 24 * q, span = v1 - v0, X = t => (t - v0) / span * W;
    x.fillStyle = "#060300"; x.fillRect(0, 0, W, H);
    x.font = `${12 * q}px "BPD Dot", monospace`; x.lineWidth = q;
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(s => span / s <= 6) || 1200;
    for (let k = Math.ceil(v0 / step); k * step <= v1; k++) { const t = k * step, p = X(t); x.strokeStyle = L.rec.m && !k ? "#FF3B1F" : "#2A1C00"; x.beginPath(); x.moveTo(p, 0); x.lineTo(p, gh); x.stroke();
      const lb = L.rec.m ? (t > 0 ? "+" : "") + (step < 1 ? t.toFixed(1) : t) : mmss(t), tw = x.measureText(lb).width; x.fillStyle = "#C98A00"; x.fillText(lb, Math.max(0, Math.min(W - tw, p - tw / 2)), H - 7 * q); }
    const i0 = Math.max(0, at(v0) - 1), i1 = Math.min(L.rows - 1, at(v1) + 1), bin = Math.max(1, Math.floor((i1 - i0) / (W / q)));
    picked.forEach((id, j) => {
      const a = L.data[id]; let lo = Infinity, hi = -Infinity;
      for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
      const h = lanes ? gh / picked.length : gh, y0 = lanes ? j * h : 0;
      if (lanes && j) { x.strokeStyle = "#3A2A00"; x.lineWidth = q; x.beginPath(); x.moveTo(0, y0); x.lineTo(W, y0); x.stroke(); }
      if (lo !== Infinity) {
        const pad = Math.max((hi - lo) * 0.08, 1e-3); lo -= pad; hi += pad;
        const Y = v => y0 + h - 3 * q - (v - lo) / (hi - lo) * (h - 6 * q);
        x.strokeStyle = CH[id].c; x.lineWidth = 2 * q; x.beginPath();
        let pen = false;
        const to = (i) => { const v = a[i]; if (isNaN(v)) { pen = false; return; } pen ? x.lineTo(X(L.t[i]), Y(v)) : x.moveTo(X(L.t[i]), Y(v)); pen = true; };
        for (let i = i0; i <= i1; i += bin) {      // zoomed out: draw the lowest and highest of each step, so a short spike never disappears
          if (bin === 1) { to(i); continue; }
          let mn = i, mx = i; for (let k = i; k < Math.min(i + bin, i1 + 1); k++) { if (a[k] < a[mn] || isNaN(a[mn])) mn = k; if (a[k] > a[mx] || isNaN(a[mx])) mx = k; }
          to(Math.min(mn, mx)); if (mn !== mx) to(Math.max(mn, mx));
        }
        x.stroke();
      }
      if (lanes) { x.fillStyle = "#060300"; x.fillRect(0, y0 + 2 * q, x.measureText(CH[id].n).width + 10 * q, 17 * q); x.fillStyle = CH[id].c; x.fillText(CH[id].n, 5 * q, y0 + 15 * q); }
    });
    x.fillStyle = "#FF3B1F"; L.marks.forEach(i => { const p = X(L.t[i]); x.beginPath(); x.moveTo(p - 6 * q, 0); x.lineTo(p + 6 * q, 0); x.lineTo(p, 10 * q); x.fill(); });
    x.strokeStyle = "#FFFFFF"; x.lineWidth = 1.5 * q; x.beginPath(); x.moveTo(X(cur), 0); x.lineTo(X(cur), gh); x.stroke();
    const i = at(cur);
    $("vTime").textContent = clock(cur);
    $("vRead").innerHTML = picked.map(id => { const [v, u] = show(id, L.data[id][i]); return `<div style="color:${CH[id].c}">${CH[id].n}<b>${v} ${u}</b></div>`; }).join("");
    feed(i);
    GaugeView.render(+$("vPage").value, $("vFace").getContext("2d"), face, { ...faceOpts($("vFace").clientWidth), src });
  }
  function play(go) {
    playing = go && !!view;
    if ($("vPlay")) $("vPlay").textContent = playing ? "Pause" : "Play";
    if (playing) { if (cur >= view.b) cur = view.a; lastT = performance.now(); requestAnimationFrame(tick); }
  }
  function tick(ts) {
    if (!playing || !view) return;
    if ($("tab-logs").hidden) { play(false); return; }
    cur += Math.max(0, ts - lastT) / 1000; lastT = ts;
    if (cur >= view.b) { cur = view.b; play(false); }
    const span = v1 - v0;
    if (cur > v1 || cur < v0) { v0 = Math.max(view.a, Math.min(cur, view.b - span)); v1 = v0 + span; }
    draw();
    if (playing) requestAnimationFrame(tick);
  }
  function touch() {
    const c = $("vCv"), pts = new Map(); let pinch = null;
    const L = view, frac = X => { const r = c.getBoundingClientRect(); return (X - r.left) / r.width; }, tAt = X => v0 + frac(X) * (v1 - v0), put = X => { cur = Math.max(L.a, Math.min(L.b, tAt(X))); draw(); };
    const set = (a, span) => { span = Math.max(1, Math.min(span, Math.max(1, L.b - L.a))); v0 = Math.max(L.a, Math.min(a, L.b - span)); v1 = v0 + span; draw(); };
    const zoom = (t, f) => set(t - (t - v0) * f, (v1 - v0) * f);
    c.onpointerdown = e => { c.setPointerCapture(e.pointerId); pts.set(e.pointerId, e.clientX);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.max(10, Math.abs(a - b)), t: tAt((a + b) / 2), s: v1 - v0 }; } else if (pts.size === 1) put(e.clientX); };
    c.onpointermove = e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, e.clientX);
      if (pinch && pts.size === 2) { const [a, b] = [...pts.values()], s = pinch.s * pinch.d / Math.max(10, Math.abs(a - b)); set(pinch.t - frac((a + b) / 2) * s, s); } else if (!pinch) put(e.clientX); };
    c.onpointerup = c.onpointercancel = e => { pts.delete(e.pointerId); if (!pts.size) pinch = null; };
    c.onwheel = e => { e.preventDefault(); zoom(tAt(e.clientX), e.deltaY > 0 ? 1.25 : 0.8); };
    $("vIn").onclick = () => zoom(cur, 0.5); $("vOut").onclick = () => zoom(cur, 2);
  }
  // Turn one row back into the messages the gauge faces read
  function feed(i) {
    const L = view, g = id => L.data[id] ? L.data[id][i] : NaN, ok = v => !isNaN(v), be = (d, o, v) => { v = Math.round(v) & 0xFFFF; d[o] = v >> 8; d[o + 1] = v & 255; };
    for (const k in src.frames) delete src.frames[k];
    // each: message, then [byte, channel, value to raw]. A message with nothing in it is left out.
    [[0x360, [[0, 0, v => v], [2, 1, v => (v + 101.3) * 10], [4, 14, v => v * 10], [6, 9, v => (v + 101.3) * 10]]], [0x361, [[0, 10, v => (v + 101.3) * 10], [2, 6, v => (v + 101.3) * 10]]], [0x362, [[0, 11, v => v * 10], [4, 17, v => v * 10]]],
      [0x368, [[0, 3, v => v * 1000]]], [0x372, [[0, 13, v => v * 10], [4, 2, v => v * 10]]], [0x3E0, [[0, 8, v => (v + 273.15) * 10], [2, 12, v => (v + 273.15) * 10], [6, 7, v => (v + 273.15) * 10]]],
      [0x3E1, [[4, 5, v => v * 10]]], [0x3E9, [[4, 4, v => v * 1000]]]].forEach(([id, parts]) => {
      const d = new Uint8Array(8); let any = false, miss = [];
      parts.forEach(([o, c, f]) => { if (ok(g(c))) { be(d, o, f(g(c))); any = true; } else miss.push(c); });
      if (id === 0x372) be(d, 6, 1013);
      if (any) src.frames[id] = { data: d, t: 0 }, src.frames[id].miss = miss;
    });
    src.has = c => ok(g(c));
    Object.assign(src.status, { kmh: ok(g(15)) ? g(15) : null, gear: ok(g(16)) ? g(16) : null, warn: L.w[i], t: 1 });
    src.mem.boostPk = L.pkB && ok(L.pkB[i]) ? L.pkB[i] : null; src.mem.iatPk = L.pkI && ok(L.pkI[i]) ? L.pkI[i] : null;
  }
  function csv(L) {
    const q = v => isNaN(v) ? "" : v, rows = [["Time (s)", ...L.ids.map(id => { const u = show(id, 1)[1]; return CH[id].n + (u ? ` (${u})` : ""); }), "Warnings"].join(",")];
    for (let r = 0; r < L.rows; r++) rows.push([L.t[r].toFixed(2), ...L.ids.map(id => q(L.data[id][r]) === "" ? "" : show(id, L.data[id][r])[0]), WARNS.filter((_, b) => L.w[r] & (1 << b)).map(w => w[0]).join(" + ")].join(","));
    const a = document.createElement("a"), at_ = L.rec.at || L.rec.t0, d = at_ ? new Date(at_ * 1000) : null, p = n => String(n).padStart(2, "0");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.join("\r\n")], { type: "text/csv" }));
    a.download = `${L.rec.m ? title(L.rec.m) : "Log"}${d ? ` ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}` : ""}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  window.addEventListener("resize", () => draw());

  // ---------- settings and wizard ----------
  const box = (id, label, onIt) => `<label class="ck2 big"><input type="checkbox" id="${id}" ${onIt ? "checked" : ""}> ${label}</label>`;
  function settingsHtml() {
    if (!status) return `<p>The logging settings did not load. Reconnect to try again.</p>`;
    const c = status.cfg;
    return `<p>Records to the gauge's SD card. Turning it on also adds the Logs tab.</p>${status.st.sd ? "" : `<p>There is no SD card in the gauge.</p>`}${box("lgOn", "Record logs", c.mode !== OFF)}` + (c.mode === OFF ? "" :
      `<div class="grid">${sel_("lgStart", "Recording starts", [[2, "With the engine"], [0, "When I tap Start"]], c.mode === 0 ? 0 : 2)}${sel_("lgRate", "Readings a second", [[10, "10"], [20, "20"], [50, "50"]], c.rate)}</div>
      <p>An hour takes about ${size(rowSize(c.ch) * c.rate * 3600)}.</p>
      <details class="sub" data-sec="logch" ${openSecs.has("logch") ? "open" : ""}><summary>What to record</summary>${CH.map((x, i) => box("lgC" + i, x.n, c.ch & (1 << i))).join("")}</details>`);
  }
  const sel_ = (id, label, opts, v) => sel(id, label, opts).replace(`value="${v}"`, `value="${v}" selected`);
  function wireSettings() {
    if (!$("lgOn")) return;
    const send = async f => { note("Saving…"); try { await apply(f); note("Saved to the gauge."); } catch (e) { note("Not saved: " + e.message + "."); } renderSettings(); showLink(); };
    $("lgOn").onchange = e => send(e.target.checked ? { ...AUTO, ch: (status.cfg.ch & ALL) || ALL } : { mode: OFF });
    if (!$("lgStart")) return;
    $("lgStart").onchange = e => send(+e.target.value ? AUTO : { mode: 0 });
    $("lgRate").onchange = e => send({ rate: +e.target.value });
    CH.forEach((_, i) => $("lgC" + i).onchange = () => { const ch = bits(CH.map((_, k) => k).filter(k => $("lgC" + k).checked)); if (!ch) { $("lgC" + i).checked = true; note("Pick at least one thing to record."); return; } send({ ch }); });
  }
  // The wizard's Logs step. w = what has been picked so far.
  const wizStart = fresh => { const c = status.cfg; return { on: fresh ? !!status.st.sd : c.mode !== OFF, g: GROUPS.map(([, l]) => fresh || !!(c.ch & bits(l))) }; };
  const wizHtml = w => `<p>${status.st.sd ? "The gauge records to its SD card while the engine runs, so you can see what happened." : "There is no SD card in the gauge. It needs one to record."}</p>${box("wzL", "Record logs", w.on)}
    <p style="margin-top:16px">What to record, as well as RPM:</p>${GROUPS.map(([n], i) => box("wzL" + i, n, w.g[i])).join("")}<p>You can pick single readings later in Settings.</p>`;
  const wizRead = (b, w) => { w.on = b.querySelector("#wzL").checked; w.g = GROUPS.map((_, i) => b.querySelector("#wzL" + i).checked); };
  async function wizSave(w, fresh) {
    const was = wizStart(false);
    let ch = fresh ? ALL : status.cfg.ch & ALL;
    GROUPS.forEach(([, l], i) => { if (fresh || w.g[i] !== was.g[i]) ch = w.g[i] ? ch | bits(l) : ch & ~bits(l); });
    ch |= 1;
    if (!w.on) { if (status.cfg.mode !== OFF) await apply({ mode: OFF }); return; }
    if (!was.on || fresh) await apply({ ...AUTO, ch }); else if (ch !== (status.cfg.ch & ALL | 1)) await apply({ ch });
  }

  return { supported, on, load, refresh, close, mark, onChunk, tickState, settingsHtml, wireSettings, wizStart, wizHtml, wizRead, wizSave, loadSaved,
    get ready() { return supported() && !!status; }, get saved() { return saved.length; }, get offline() { return offline; }, set offline(v) { offline = v; } };
})();
