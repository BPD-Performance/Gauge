"use strict";
// My cars and the setup wizard.
// A car = a name and all the gauge settings. The gauge always holds the correct copy for the car it is fitted to; this phone
// keeps a copy of every car it has seen, so the gauge can be moved between cars. The Bluetooth PIN is never part of a car.

const Cars = (() => {
  const KEY = "bpdProfiles", ACT = "bpdActive";          // names kept from the older version, so saved cars carry over
  const PG = { boost: 0, oil: 1, afr: 2, tach: 3, coolant: 4, fuel: 5, iat: 6, monitor: 7, keypad: 8, alerts: 9 };
  // Things not every car has. pages and warns are switched on or off with each one.
  const SENSORS = [
    { k: "oilP", label: "Oil pressure", pages: [PG.oil], warn: "w_op" },
    { k: "oilT", label: "Oil temperature", pages: [PG.oil], warn: "w_ot" },
    { k: "wb", label: "Wideband (lambda)", pages: [PG.afr], warn: "w_lean" },
    { k: "fuelP", label: "Fuel pressure", pages: [PG.fuel], warn: "w_fd" },
    { k: "cltP", label: "Coolant pressure", pages: [], warn: "w_cp" }];

  let cars = {}, activeId = null, wizardOpen = false, asking = false;
  try { cars = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; activeId = localStorage.getItem(ACT); } catch { cars = {}; }
  if (!cars[activeId]) activeId = null;

  const clone = o => JSON.parse(JSON.stringify(o));
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(cars)); if (activeId) localStorage.setItem(ACT, activeId); } catch {} };
  const active = () => cars[activeId] || null;
  const newId = () => "p" + Math.random().toString(36).slice(2, 10);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const cleanName = s => String(s || "").replace(/[^A-Za-z0-9 _-]/g, "").trim().slice(0, 24);

  // ---------- dialogs ----------
  function modal(build) {
    return new Promise(res => {
      const m = document.createElement("div");
      m.className = "mdl";
      m.innerHTML = `<div class="box" role="dialog" aria-modal="true"></div>`;
      document.body.appendChild(m);
      build(m.firstChild, v => { m.remove(); res(v); });
    });
  }
  const choose = (title, text, opts) => modal((box, close) => {
    box.innerHTML = `<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ""}` + opts.map((o, i) =>
      `<button class="btn opt ${o.ghost ? "ghost" : ""}" type="button" data-i="${i}">${esc(o.label)}</button>`).join("");
    box.querySelectorAll("[data-i]").forEach(b => b.onclick = () => close(opts[+b.dataset.i].value));
  });
  const askName = (title, def) => modal((box, close) => {
    box.innerHTML = `<h3>${esc(title)}</h3><label for="carNm">Name</label><input id="carNm" maxlength="24" value="${esc(def || "")}">
      <div class="actions"><button class="btn ghost" id="carNo" type="button">Cancel</button><button class="btn" id="carOk" type="button">Save</button></div>`;
    box.querySelector("#carOk").onclick = () => close(cleanName(box.querySelector("#carNm").value) || null);
    box.querySelector("#carNo").onclick = () => close(null);
  });

  // ---------- saving ----------
  function use(id, name, settings) {                     // make this the current car, with the settings the gauge now has
    const same = id === activeId, c = cars[id] || (cars[id] = { id, name: "My car" });
    if (name) c.name = name;
    c.settings = clone(settings); c.lastConnected = Date.now();
    if (Keys.supported()) c.keys = Keys.now;            // what the gauge's keypad buttons are called in this car
    activeId = id; persist();
    if (!same || !c.screens) loadScreens(c.screens);
  }
  function store(settings) { const c = active(); if (c) { c.settings = clone(settings); persist(); } }
  function saveScreens(list) { const c = active(); if (c) { c.screens = clone(list); persist(); } }
  function saveKeys(k) { const c = active(); if (c) { c.keys = k; persist(); } }
  async function tellGauge(id, name, state) {            // which car is on the gauge now
    if (gaugeInfo && gaugeInfo.setup === undefined) return;   // older firmware does not store it
    const r = await cmd({ cmd: "setupset", state, pid: id, pname: name });
    if (!r.ok) throw new Error(r.err || "the gauge refused");
  }

  // ---------- on connect ----------
  // The gauge's own settings always win. They can only be changed while connected, so there is never anything to compare.
  async function onConnect(info, gS) {
    if (wizardOpen || asking) return;                    // the link dropped and came back during a question: carry on with it
    asking = true;
    try { await findCar(info, gS); } finally { asking = false; }
  }
  async function findCar(info, gS) {
    const old = info.setup === undefined;                // firmware from before cars existed
    const id = old ? "dev" + (localStorage.getItem("gaugeId") || "x").replace(/[^A-Za-z0-9]/g, "").slice(0, 10) : info.pid;
    if (id) { use(id, info.pname || (cars[id] || {}).name || "My car", gS); return; }
    if (info.setup !== 0) { const n = newId(); await tellGauge(n, "My car", info.setup); use(n, "My car", gS); return; }
    // A gauge that has not been set up
    const saved = Object.values(cars).filter(c => c.settings);
    if (saved.length) {
      const c = await choose("Which car is this gauge in?", "", [...saved.map(x => ({ label: x.name, value: x.id })), { label: "Set up a new car", ghost: true, value: "" }]);
      if (c) { try { await switchTo(c); return; } catch (e) { linkMsg("Could not load that car: " + e.message); } }
    }
    if (await wizard(true)) return;
    const n = newId(); await tellGauge(n, "My car", 1); use(n, "My car", gS);     // cancelled: keep the gauge's basic view
  }

  async function switchTo(id) {
    const c = cars[id];
    await flushSave();
    const got = await pushSettings(cleaned(c.settings));
    await Keys.push(c.keys);
    await tellGauge(id, c.name, 2);
    S = got; use(id, c.name, got); settingsChanged();
  }
  const cleaned = s => { const o = clone(s); if (o.on) HIDDEN_PAGES.forEach(p => { if (o.on[p] !== undefined) o.on[p] = 0; }); if (o.spdSrc === 3) o.spdSrc = 0;
    delete o.gauge_skin;                                 // the gauge has one look
    if (S && o.order && o.order.length !== S.order.length) delete o.order;   // saved by firmware with a different number of pages
    return o; };

  // ---------- setup wizard ----------
  // Asks what the car has, saves it to the gauge and this phone, then the app shows only what is needed.
  // Nothing is sent until Finish. fresh = a new car; otherwise it edits the current one.
  async function wizard(fresh) {
    if (!connected || !S || wizardOpen) return false;
    wizardOpen = true;
    await flushSave();
    const w = cleaned(S), was = {};
    w.name = fresh ? "" : (active() || {}).name || "";
    SENSORS.forEach(x => { was[x.k] = !!w[x.warn + "_on"] && x.pages.every(p => w.on[p]); });
    const has = { ...was };
    let keypad = !!w.on[PG.keypad];
    const logs = Logs.ready ? Logs.wizStart(fresh) : null;      // null = this gauge cannot log
    const LIMITS = [["w_clt", "Water temperature above", "t"], ["w_op", "Oil pressure below", "p", "oilP"], ["w_bst", "Boost above", "p"], ["w_shift", "Redline (rpm)", "r"]];
    const tick = (id, label, on) => `<label class="ck2 big"><input type="checkbox" id="${id}" ${on ? "checked" : ""}> ${label}</label>`;
    const steps = [
      { t: "Name your car", html: () => `<label for="wName">Name</label><input id="wName" maxlength="24" placeholder="My car" value="${esc(w.name)}">`,
        read: b => { w.name = cleanName(b.querySelector("#wName").value); } },
      { t: "What does it have?", html: () => `<p>Tick the sensors that are fitted. The rest stay hidden.</p>${SENSORS.map(x => tick("wz_" + x.k, x.label, has[x.k])).join("")}
          <p style="margin-top:16px">Do you want to use the CAN keypad?</p>${tick("wz_keypad", "Show the CAN keypad", keypad)}`,
        read: b => { SENSORS.forEach(x => { has[x.k] = b.querySelector("#wz_" + x.k).checked; }); keypad = b.querySelector("#wz_keypad").checked; } },
      ...(logs ? [{ t: "Logs", html: () => Logs.wizHtml(logs), read: b => Logs.wizRead(b, logs) }] : []),
      { t: "Units", html: () => sel("wPu", "Pressure", PU) + sel("wTu", "Temperature", TU) + sel("wSu", "Speed", SU),
        init: b => { b.querySelector("#wPu").value = w.pu; b.querySelector("#wTu").value = w.tu; b.querySelector("#wSu").value = w.su; },
        read: b => { w.pu = +b.querySelector("#wPu").value; w.tu = +b.querySelector("#wTu").value; w.su = +b.querySelector("#wSu").value; } },
      { t: "Warn me when", html: () => LIMITS.filter(l => !l[3] || has[l[3]]).map(([k, l, t]) => `<div class="wlim">${fld("wz_" + k, `${l} ${uLbl(t, w)}`, `value="${shown(w[k], t, w)}"`)}</div>`).join("") + `<p>You can change these any time in Settings.</p>`,
        read: (b, back) => { for (const [k, l, t] of LIMITS) { const i = b.querySelector("#wz_" + k); if (!i || i.value === shown(w[k], t, w)) continue;
          const v = metric(i.value, t, w); if (v === null) { if (back) continue; i.focus(); return `${l}: enter a number.`; } w[k] = v; } } },
      { t: "Ready to save", html: () => `<table class="diff">${[["Car", w.name || "My car"], ["Sensors", SENSORS.filter(x => has[x.k]).map(x => x.label).join(", ") || "Standard ones only"], ["CAN keypad", keypad ? "On" : "Off"], ...(logs ? [["Logs", logs.on ? "On" : "Off"]] : []),
          ["Units", [PU[w.pu], TU[w.tu], SU[w.su]].join(", ")]].map(([a, b]) => `<tr><th>${a}</th><td>${esc(b)}</td></tr>`).join("")}</table>` }];

    const finish = async () => {
      if (!connected) throw new Error("the gauge is not connected. Wait for it to reconnect, then tap Finish again");
      const n = clone(w); delete n.name; n.lam = 1;
      if (fresh) { [PG.boost, PG.tach, PG.coolant, PG.iat, PG.monitor, PG.alerts].forEach(p => n.on[p] = 1);
        ["w_clt", "w_bst", "w_iat", "w_bat", "w_duty", "w_shift"].forEach(k => n[k + "_on"] = 1);
        n.gearSrc = 1; n.spdSrc = 0; }                   // gear and speed as the ECU sends them, until gearing is entered
      SENSORS.forEach(x => { if (fresh || has[x.k] !== was[x.k]) n[x.warn + "_on"] = has[x.k] ? 1 : 0; });
      const pageOf = p => SENSORS.filter(x => x.pages.includes(p));
      [PG.oil, PG.afr, PG.fuel].forEach(p => { if (fresh || pageOf(p).some(x => has[x.k] !== was[x.k])) n.on[p] = pageOf(p).some(x => has[x.k]) ? 1 : 0; });
      n.on[PG.keypad] = keypad ? 1 : 0;
      if (n.tachmax <= n.w_shift) n.tachmax = Math.min(10000, Math.ceil((n.w_shift + 500) / 1000) * 1000);   // the dial must reach the redline
      if (logs) await Logs.wizSave(logs, fresh);
      const got = await pushSettings(n), id = fresh || !activeId ? newId() : activeId, name = w.name || "My car";
      if (fresh) await Keys.push(null);                  // a new car starts with blank keypad buttons
      await tellGauge(id, name, 2);
      const before = S.on;
      S = got; use(id, name, got);
      if (!fresh) got.on.forEach((v, p) => { if (v && !before[p] && p !== PG.keypad && !screens.some(s => s.includes(p))) addToScreens(p); });
      settingsChanged();
    };

    let i = 0;
    const ok = await modal((box, close) => {
      const draw = () => {
        const s = steps[i], last = i === steps.length - 1;
        box.innerHTML = `<div class="steps">STEP ${i + 1} OF ${steps.length}</div><h3>${s.t}</h3>${s.html()}<p class="err" id="wErr" role="alert"></p>
          <div class="actions"><button class="btn ghost" id="wBack" type="button">${i ? "Back" : "Cancel"}</button><button class="btn" id="wNext" type="button">${last ? "Finish" : "Next"}</button></div>`;
        if (s.init) s.init(box);
        const next = box.querySelector("#wNext"), back = box.querySelector("#wBack"), err = box.querySelector("#wErr");
        back.onclick = () => { if (!i) { close(false); return; } if (s.read) s.read(box, true); i--; draw(); };
        next.onclick = async () => {
          const bad = s.read && s.read(box);
          if (bad) { err.textContent = bad; return; }
          if (!last) { i++; draw(); return; }
          next.disabled = back.disabled = true; next.textContent = "Saving…"; err.textContent = "";
          try { await finish(); close(true); }
          catch (e) { next.disabled = back.disabled = false; next.textContent = "Finish"; err.textContent = "Not saved: " + e.message + "."; }
        };
      };
      draw();
    });
    wizardOpen = false;
    return ok;
  }

  // ---------- My cars (in Settings) ----------
  function render(el) {
    const list = Object.values(cars).sort((a, b) => (b.id === activeId) - (a.id === activeId) || (b.lastConnected || 0) - (a.lastConnected || 0));
    el.innerHTML = list.map(c => `<div class="pr"><span class="nm">${esc(c.name)}</span>${c.id === activeId ? `<span class="act">IN USE</span>` :
        `<button class="btn ghost" type="button" data-use="${esc(c.id)}" ${c.settings ? "" : "disabled"}>Use</button><button class="btn ghost red" type="button" data-del="${esc(c.id)}">Delete</button>`}</div>`).join("") +
      `<div class="actions"><button class="btn" id="carAdd" type="button">+ Add a car</button><button class="btn ghost" id="carEdit" type="button">Run setup again</button><button class="btn ghost" id="carRen" type="button">Rename</button></div>`;
    el.querySelectorAll("[data-use]").forEach(b => b.onclick = async () => {
      const c = cars[b.dataset.use];
      if (!confirm(`Put ${c.name}'s settings on this gauge?`)) return;
      note("Switching car…");
      try { await switchTo(c.id); note(`Now using ${c.name}.`); } catch (e) { note("Could not switch: " + e.message + "."); await rereadSettings(); }
    });
    el.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { const c = cars[b.dataset.del]; if (confirm(`Delete ${c.name} from this phone?`)) { delete cars[c.id]; persist(); render(el); } });
    el.querySelector("#carAdd").onclick = () => wizard(true);
    el.querySelector("#carEdit").onclick = () => wizard(false);
    el.querySelector("#carRen").onclick = async () => {
      const c = active(), n = c && await askName("Rename car", c.name); if (!n) return;
      try { await cmd({ cmd: "setupset", pid: c.id, pname: n }); c.name = n; persist(); render(el); showLink(); note("Saved."); } catch (e) { note("Not saved: " + e.message + "."); }
    };
  }

  return { modal, onConnect, wizard, render, active, store, saveScreens, saveKeys };
})();
