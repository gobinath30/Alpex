"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
let S = null, ROWS = [], EDIT = null, FILES = [], REMOVE = [];
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const dmy = iso => { if (!iso) return ""; const [y, m, d] = iso.split("-"); return `${d}-${MON[+m - 1]}-${y.slice(2)}`; };
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const dec = cur => (S.currencies[cur] || {dec: 2}).dec;
function fmt(cents, cur) {
  const d = dec(cur), sym = (S.currencies[cur] || {sym: cur}).sym;
  return sym + " " + new Intl.NumberFormat(cur === "INR" ? "en-IN" : "en-US", {minimumFractionDigits: d, maximumFractionDigits: d}).format(cents / 100);
}
function toast(msg, bad) { const t = $("#toast"); t.textContent = msg; t.className = bad ? "bad" : ""; t.style.display = "block"; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = "none", bad ? 6000 : 3500); }
async function api(url, opt = {}) {
  const r = await fetch(url, {headers: {"Content-Type": "application/json"}, ...opt, body: opt.body ? JSON.stringify(opt.body) : undefined});
  const j = await r.json().catch(() => ({error: "Server did not answer"}));
  if (!r.ok) throw new Error(j.error || "Error");
  return j;
}
const showErr = (id, e) => { const el = $(id); el.textContent = e ? (e.message || e) : ""; el.style.display = e ? "block" : "none"; };

// ------------------------------------------------------------ combo (drop-down + "Custom…")
function combo(host, kind, value, onChange) {
  const vals = (S.lists[kind] || []).map(x => x.v);
  host.innerHTML = "";
  const wrap = document.createElement("div"); wrap.className = "combo";
  const sel = document.createElement("select");
  const fill = v => {
    const list = vals.slice(); if (v && !list.includes(v)) list.push(v);
    sel.innerHTML = `<option value="">– select –</option>` + list.map(x => `<option>${esc(x)}</option>`).join("") + `<option value="__c">✚ Custom…</option>`;
    sel.value = v || "";
  };
  fill(value); wrap.append(sel); host.append(wrap);
  sel.onchange = () => {
    if (sel.value !== "__c") { host._last = sel.value; return onChange && onChange(sel.value); }
    const inp = document.createElement("input"); inp.placeholder = "Type your own value";
    const ok = document.createElement("button"); ok.textContent = "Add"; ok.className = "sm pri";
    const no = document.createElement("button"); no.textContent = "✕"; no.className = "sm";
    sel.style.display = "none"; wrap.append(inp, ok, no); inp.focus();
    const done = async add => {
      const v = inp.value.trim().toUpperCase();
      inp.remove(); ok.remove(); no.remove(); sel.style.display = "";
      if (add && v) {
        if (kind !== "country") { try { S = await api("/api/lists", {method: "POST", body: {kind, value: v}}); } catch (e) { toast(e.message, 1); } }
        if (!vals.includes(v)) vals.push(v);
        fill(v); onChange && onChange(v);
      } else fill(host._last || "");
    };
    ok.onclick = () => done(true); no.onclick = () => done(false);
    inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); done(true); } if (e.key === "Escape") done(false); };
  };
  host.get = () => sel.value === "__c" ? "" : sel.value;
  host.set = v => { fill(v); host._last = v; };
  host._last = value;
}

// ------------------------------------------------------------ profile form (register + settings)
function signaturePad(host, existing) {
  host.innerHTML = `<canvas class="pad"></canvas>
    <div style="display:flex;gap:8px;margin-top:6px;align-items:center"><button class="sm" type="button" data-a="clr">Clear</button>
    <button class="sm" type="button" data-a="up">Upload signature image</button><input type="file" accept="image/*" style="display:none">
    <span class="hint">Sign with the mouse / touchpad / pen</span></div>`;
  const cv = host.querySelector("canvas"), file = host.querySelector("input[type=file]");
  let dirty = false, drawing = false;
  const fit = () => { const r = cv.getBoundingClientRect(); cv.width = r.width * 2; cv.height = r.height * 2; const g = cv.getContext("2d"); g.scale(2, 2); g.lineWidth = 2.2; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#0b1f66"; };
  requestAnimationFrame(() => {
    fit();
    if (existing) { const im = new Image(); im.onload = () => { const r = cv.getBoundingClientRect(), s = Math.min(r.width / im.width, r.height / im.height, 1); cv.getContext("2d").drawImage(im, 0, 0, im.width * s, im.height * s); }; im.src = existing; }
  });
  const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.onpointerdown = e => { drawing = true; dirty = true; cv.setPointerCapture(e.pointerId); const g = cv.getContext("2d"); g.beginPath(); g.moveTo(...pos(e)); };
  cv.onpointermove = e => { if (!drawing) return; const g = cv.getContext("2d"); g.lineTo(...pos(e)); g.stroke(); };
  cv.onpointerup = () => drawing = false;
  host.querySelector("[data-a=clr]").onclick = () => { cv.getContext("2d").clearRect(0, 0, cv.width, cv.height); dirty = true; existing = null; host._cleared = true; };
  host.querySelector("[data-a=up]").onclick = () => file.click();
  file.onchange = () => {
    const f = file.files[0]; if (!f) return;
    const rd = new FileReader(); rd.onload = () => { const im = new Image(); im.onload = () => {
      const g = cv.getContext("2d"), r = cv.getBoundingClientRect(); g.clearRect(0, 0, cv.width, cv.height);
      const s = Math.min(r.width / im.width, r.height / im.height); g.drawImage(im, 0, 0, im.width * s, im.height * s); dirty = true; }; im.src = rd.result; };
    rd.readAsDataURL(f);
  };
  const blank = () => { const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return false; return true; };
  return () => dirty && !blank() ? cv.toDataURL("image/png") : (host._cleared ? "" : null);
}

function profileForm(host, p, isReg) {
  p = p || {company: "Alpitronic India Private Limited", company_address: "B wing Sr. No. 210/3, Lunkad Sky Cruise, Konark Nagar, Pune, 411014",
            home_country: "India", home_currency: "INR", id_prefix: "", id_sep: "-", id_digits: 3, id_next: 1, rno_mode: "auto"};
  const countries = Object.keys(S.countries).sort();
  host.innerHTML = `<div class="grid">
    <div class="c2" style="grid-column:span 2"><label>Title</label><select data-k="title">${["Mr.", "Ms.", "Mrs.", "Dr.", ""].map(t => `<option value="${t}" ${t === (p.title ?? "Mr.") ? "selected" : ""}>${t || "(none)"}</option>`).join("")}</select></div>
    <div class="c4"><label>Full name *</label><input data-k="name" value="${esc(p.name)}" placeholder="e.g. Firstname Lastname"></div>
    <div class="c6"><label>Position *</label><input data-k="position" value="${esc(p.position)}" placeholder="e.g. Service Engineer"></div>
    <div class="c6"><label>E-mail *</label><input data-k="email" type="email" value="${esc(p.email)}"></div>
    <div class="c6"><label>Supervisor name (signs the report)</label><input data-k="supervisor" value="${esc(p.supervisor)}" placeholder="e.g. Mr. Firstname Lastname"></div>
    <div class="c6"><label>Company</label><input data-k="company" value="${esc(p.company)}"></div>
    <div class="c6"><label>Home country (report currency)</label><select data-k="home_country">${countries.map(c => `<option ${c === p.home_country ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
    <div class="c12"><label>Company address</label><input data-k="company_address" value="${esc(p.company_address)}"></div>
    <div class="c12" style="margin-top:6px"><label style="font-size:14px;color:var(--ink);font-weight:600">Which bill ID number format do you want?</label>
      <div class="opt" id="idOpts">
        <label><input type="radio" name="idf" value="3">GS-001 (recommended)</label>
        <label><input type="radio" name="idf" value="1">GS-1</label>
        <label><input type="radio" name="idf" value="4">GS-0001</label>
        <label><input type="radio" name="idf" value="c">Custom</label></div></div>
    <div class="c3"><label>Prefix (your initials)</label><input data-k="id_prefix" maxlength="8" value="${esc(p.id_prefix)}"></div>
    <div class="c3"><label>Separator</label><select data-k="id_sep">${["-", "/", "_", ""].map(s => `<option value="${s}" ${s === p.id_sep ? "selected" : ""}>${s || "(none)"}</option>`).join("")}</select></div>
    <div class="c3"><label>Number of digits</label><select data-k="id_digits">${[1, 2, 3, 4, 5, 6].map(n => `<option ${n == p.id_digits ? "selected" : ""}>${n}</option>`).join("")}</select></div>
    <div class="c3"><label>${isReg ? "Start from number" : "Next number"}</label><input data-k="id_next" type="number" min="1" value="${esc(p.id_next)}"></div>
    <div class="c12">Your bills will be numbered <span class="idbadge" id="idPrev"></span>${isReg ? "" : ' <span class="hint">(changes apply to new bills only – saved bills keep their number)</span>'}</div>
    <div class="c12"><label>Bill number</label><select data-k="rno_mode">
      <option value="auto"${p.rno_mode === "auto" ? " selected" : ""}>Automatic only – every bill gets the next number</option>
      <option value="manual"${p.rno_mode !== "auto" ? " selected" : ""}>Manual + automatic – type the bill's number, or leave empty for the next number</option></select>
      <div class="hint">A number can never be used twice. Saved bills keep their number.</div></div>
    <div class="c12"><label>Signature *</label><div id="sigHost"></div></div></div>`;
  const q = k => host.querySelector(`[data-k=${k}]`);
  const prev = () => {
    const pre = (q("id_prefix").value || "XX").toUpperCase(), sep = q("id_sep").value, dg = +q("id_digits").value, n = +q("id_next").value || 1;
    host.querySelector("#idPrev").textContent = `${pre}${sep}${String(n).padStart(dg, "0")}, ${pre}${sep}${String(n + 1).padStart(dg, "0")}, …`;
    const r = host.querySelector(`#idOpts input[value="${sep === "-" && [1, 3, 4].includes(dg) ? dg : "c"}"]`); if (r) r.checked = true;
  };
  host.querySelectorAll("#idOpts input").forEach(r => r.onchange = () => { if (r.value !== "c") { q("id_sep").value = "-"; q("id_digits").value = r.value; } prev(); });
  let autoPrefix = !p.id_prefix;
  q("name").oninput = () => { if (autoPrefix) q("id_prefix").value = q("name").value.trim().split(/\s+/).filter(Boolean).map(w => w[0]).join("").slice(0, 3).toUpperCase(); prev(); };
  q("id_prefix").oninput = () => { autoPrefix = false; prev(); };
  ["id_sep", "id_digits", "id_next"].forEach(k => q(k).oninput = prev);
  prev();
  const sig = signaturePad(host.querySelector("#sigHost"), p.signature ? "/file/" + p.signature : null);
  return () => {
    const o = {}; host.querySelectorAll("[data-k]").forEach(el => o[el.dataset.k] = el.value);
    o.home_currency = S.countries[o.home_country] || "INR"; o.id_digits = +o.id_digits; o.id_next = +o.id_next;
    const s = sig(); if (s) o.signature = s; else if (s === "" ) o.signature = "";
    return o;
  };
}

// ------------------------------------------------------------ boot
async function boot() {
  S = await api("/api/state");
  if (!S.profile) {
    $("#vReg").style.display = "block"; $("#vMain").style.display = "none";
    const get = profileForm($("#regForm"), null, true);
    $("#bRegister").onclick = async () => {
      showErr("#regErr");
      try {
        const o = get(); if (!o.signature) throw new Error("Please sign in the signature box (or upload a signature image)");
        S = await api("/api/register", {method: "POST", body: o}); toast("Registered. Add your first bill.");
        $("#vReg").style.display = "none"; $("#regForm").innerHTML = ""; startMain();
      } catch (e) { showErr("#regErr", e); }
    };
    $("#bRegJoin").onclick = () => renderSync($("#regSync"), true);
  } else startMain();
  setInterval(syncPoll, 20000);
}

// ------------------------------------------------------------ sync between devices
let SYREV = null;
async function syncPoll() {   // another device's changes arrived -> refresh, but never while a form is open
  try {
    const r = await api("/api/sync/rev");
    if (SYREV !== null && r.rev !== SYREV && S.profile && !document.querySelector(".modal.on")) { S = await api("/api/state"); fillTripFilter(); await load(); toast("☁ Changes from your other device were added"); }
    if (SYREV === null || !document.querySelector(".modal.on")) SYREV = r.rev;
  } catch (e) { /* server restarting */ }
}
const ago = iso => { if (!iso) return "never"; const s = Math.round((Date.now() - Date.parse(iso + "Z")) / 1000); return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
async function renderSync(host, isReg) {
  host.innerHTML = '<span class="hint">Checking…</span>';
  const st = await api("/api/sync"), peers = Object.entries(st.peers || {});
  const peerTbl = peers.length ? `<table class="list" style="border:none;margin:8px 0"><thead><tr><th>Other device</th><th>Receipt numbers from</th><th class="num">Bills it made</th><th>Last seen</th></tr></thead><tbody>
    ${peers.map(([id, p]) => `<tr><td>${esc(p.name)}</td><td>${p.block_start}</td><td class="num">${p.own_bills ?? ""}</td><td>${ago(p.written)}</td></tr>`).join("")}</tbody></table>` : "";
  const fmtNo = n => S.profile ? `${S.profile.id_prefix}${S.profile.id_sep}${String(n).padStart(S.profile.id_digits, "0")}` : n;
  if (st.on) {
    host.innerHTML = `<div class="card" style="min-width:auto;border-color:${st.error ? "var(--bad)" : "var(--ok)"}">
      <b>${st.error ? "⚠ Sync problem" : "✔ Sync is on"}</b> – this device: <b>${esc(st.device_name)}</b> · receipt numbers ${fmtNo(st.block_start)}${st.block_end ? " – " + fmtNo(st.block_end) : " onwards"}
      <div class="hint">Last sync ${ago(st.last)} · checks every 30 s · folder: ${esc(st.folder)}</div>
      ${st.error ? `<div class="miss">${esc(st.error)}</div>` : ""}
      ${st.pending ? `<div class="hint">⏳ ${st.pending} item(s) waiting for OneDrive to finish downloading photos – they come automatically.</div>` : ""}
      ${(st.conflicts || []).map(c => `<div class="miss">⚠ ${esc(c)}</div>`).join("")}
      <div class="hint">Data on this device: ${esc(st.data_dir)}</div></div>${peerTbl || '<div class="hint" style="margin:6px 0">No other device yet. On the other device open Alpex and choose "Join through OneDrive".</div>'}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="sm pri" id="sNow">⟳ Sync now</button><button class="sm" id="sEdit">Change name / numbers</button><button class="sm dang" id="sOff">Turn sync off</button></div>`;
    $("#sNow").onclick = async () => { $("#sNow").disabled = true; await api("/api/sync/now", {method: "POST", body: {}}); S = await api("/api/state"); await load(); renderSync(host, isReg); toast("Synced"); };
    $("#sOff").onclick = async () => { if (!confirm("Turn sync off on this device?\nNothing is deleted. New bills stay here until you turn it on again.")) return; await api("/api/sync/disable", {method: "POST", body: {}}); renderSync(host, isReg); };
    $("#sEdit").onclick = () => syncForm(host, st, isReg);
    return;
  }
  syncForm(host, st, isReg);
}
function syncForm(host, st, isReg) {
  const peers = Object.values(st.peers || {}), first = !peers.length;
  const start = st.on ? st.block_start : (first ? 1 : st.suggest_block);
  host.innerHTML = `<div class="hint" style="margin-bottom:8px">Your bills, photos, trips and signature are copied through your company OneDrive to your other devices (PC / laptop, later the iPhone app). Every device keeps its own copy and works without internet; changes meet in OneDrive. Nothing goes anywhere else.</div>
    ${first ? `<div class="hint">No other device in this folder yet – <b>this device becomes the first</b> and brings its ${st.local_bills} bills.</div>`
            : `<div class="hint"><b>Found in the folder:</b> ${peers.map(p => `${esc(p.name)} (numbers from ${p.block_start}, ${p.bills} bills)`).join(", ")}</div>`}
    ${st.will_move && st.local_bills ? `<div class="hint" style="margin-top:6px">ℹ Your Alpex data will move from the OneDrive app folder to this device's own folder (a database shared through OneDrive gets damaged when two devices use it). It is copied and checked first; the old folder stays as a backup.</div>` : ""}
    <div class="grid" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px">
      <div style="grid-column:1/3"><label>Sync folder in OneDrive</label><input id="sFolder" value="${esc(st.folder)}"></div>
      <div><label>Name of this device</label><input id="sName" value="${esc(st.device_name)}" placeholder="e.g. Office PC"></div>
      <div><label>Receipt numbers of this device start at</label><input id="sBlock" inputmode="numeric" value="${esc(start)}">
        <div class="hint">${first ? "1 = keep counting as now." : "Each device has its own range so two devices never give the same number."}</div></div></div>
    <div class="err" id="sErr"></div>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="sm pri" id="sOn">${st.on ? "Save" : isReg ? "☁ Join and copy my data here" : "☁ Turn sync on"}</button>${st.on ? '<button class="sm" id="sBack">Cancel</button>' : ""}</div>`;
  if ($("#sBack")) $("#sBack").onclick = () => renderSync(host, isReg);
  $("#sOn").onclick = async () => {
    showErr("#sErr"); $("#sOn").disabled = true; $("#sOn").textContent = "Working… (first time copies all photos)";
    try {
      const r = await api("/api/sync/enable", {method: "POST", body: {folder: $("#sFolder").value, device_name: $("#sName").value, block_start: $("#sBlock").value}});
      S = await api("/api/state");
      if (r.moved) toast(`Data moved to this device (${r.moved.bills} bills, checked) – sync is on`); else toast("Sync is on");
      if (isReg) {
        if (!S.profile) { host.innerHTML = '<div class="hint">⏳ Joined. Waiting for OneDrive to bring your data… this page continues by itself.</div>'; const iv = setInterval(async () => { await api("/api/sync/now", {method: "POST", body: {}}); S = await api("/api/state"); if (S.profile) { clearInterval(iv); location.reload(); } }, 10000); return; }
        location.reload(); return;
      }
      await load(); renderSync(host, isReg);
    } catch (e) { showErr("#sErr", e); $("#sOn").disabled = false; $("#sOn").textContent = st.on ? "Save" : "☁ Turn sync on"; }
  };
}

function startMain() {
  $("#vMain").style.display = "block";
  ["#bNew", "#bBatch", "#bPhone", "#bExport", "#bSettings", "#bNewTrip", "#tabs"].forEach(b => $(b).style.display = "");
  $("#who").textContent = `| ${S.profile.name} · ${S.profile.position}`;
  fillTripFilter();
  if (!$("#fFrom").value && !$("#fTo").value) preset("month"); else load();
}

// ------------------------------------------------------------ trips helpers
let VIEW = "bills";
// open trip = end "" (end date not known yet): covers every day from its start, also across months, until an end date is set
const tEnd = t => t.end || "9999-12-31";
const tEndTxt = t => t.end ? dmy(t.end) : "open";
const tripName = t => `${t.code} · ${t.site} (${dmy(t.start)} – ${tEndTxt(t)})`;
const tripDays = t => Math.round((Date.parse(t.end || (today() > t.start ? today() : t.start)) - Date.parse(t.start)) / 864e5) + 1;   // open = up to today (same as PDF)
const tripOn = d => (S.trips || []).find(t => t.start <= d && tEnd(t) >= d);
function fillTripFilter() {
  const v = $("#fTrip").value;
  $("#fTrip").innerHTML = `<option value="">All bills</option><option value="none">No trip (HQ / local)</option>` + (S.trips || []).map(t => `<option value="${t.id}">${esc(tripName(t))}</option>`).join("");
  $("#fTrip").value = [...$("#fTrip").options].some(o => o.value === v) ? v : "";
}
$("#fTrip").onchange = () => load();
document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => {
  VIEW = b.dataset.v; document.querySelectorAll("#tabs button").forEach(x => x.classList.toggle("on", x === b));
  $("#pBills").style.display = VIEW === "bills" ? "" : "none"; $("#pTrips").style.display = VIEW === "trips" ? "" : "none"; $("#pAna").style.display = VIEW === "ana" ? "" : "none";
  render();
});

function preset(k) {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const iso = x => { x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
  let f = "", t = "";
  if (k === "month") { f = iso(new Date(y, m, 1)); t = iso(new Date(y, m + 1, 0)); }
  if (k === "last") { f = iso(new Date(y, m - 1, 1)); t = iso(new Date(y, m, 0)); }
  if (k === "year") { f = `${y}-01-01`; t = `${y}-12-31`; }
  $("#fFrom").value = f; $("#fTo").value = t; load();
}
document.querySelectorAll("[data-p]").forEach(b => b.onclick = () => preset(b.dataset.p));
["#fFrom", "#fTo", "#fDel"].forEach(id => $(id).onchange = () => load());
let qT; $("#fQ").oninput = () => { clearTimeout(qT); qT = setTimeout(load, 250); };

async function load() {
  const u = new URLSearchParams({from: $("#fFrom").value, to: $("#fTo").value, q: $("#fQ").value, deleted: $("#fDel").checked ? 1 : 0, trip: $("#fTrip").value});
  ROWS = await api("/api/expenses?" + u);
  render();
}
const sortCurs = obj => Object.keys(obj).sort((a, b) => (a !== S.profile.home_currency) - (b !== S.profile.home_currency) || a.localeCompare(b));
const sumBy = (rows, key) => { const o = {}; rows.forEach(r => { const k = key(r); o[k] = o[k] || {}; o[k][r.currency] = (o[k][r.currency] || 0) + r.amount_cents; }); return o; };
const money = o => sortCurs(o).map(c => fmt(o[c], c)).join(" + ") || "–";

function totals(rows) { const t = {}; rows.forEach(r => t[r.currency] = (t[r.currency] || 0) + r.amount_cents); return t; }

function render() {
  if (VIEW === "trips") return renderTrips();
  if (VIEW === "ana") return renderAna();
  const del = $("#fDel").checked;
  if (!ROWS.length) { renderCards([], del); $("#tbl").innerHTML = `<div class="empty">${del ? "No deleted bills." : "No bills in this range. Click <b>＋ New bill</b> to add one."}</div>`; return; }
  // column filters (row under the header) – options come from the bills in range
  const opts = k => [...new Set(ROWS.map(r => String(bval(r, k))))].filter(x => x !== "").sort();
  Object.keys(BF).forEach(k => { if (BSEL.has(k) && BF[k] && !opts(k).includes(BF[k])) delete BF[k]; });
  const fc = (k, tp) => tp === "sel" ? `<select data-bf="${k}"><option value="">All</option>${opts(k).map(o => `<option ${BF[k] === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`
    : `<input data-bf="${k}" value="${esc(BF[k] || "")}" placeholder="${tp === "num" ? "≥50 · <10 · =25" : "filter…"}">`;
  $("#tbl").innerHTML = `<table class="list"><thead><tr><th>Receipt No</th><th>Date</th><th>Trip</th><th>Description</th><th>Identifier</th><th>Person</th><th>Expense column</th><th>Country</th><th class="num">Amount</th><th>Bill</th><th>Remarks</th><th></th></tr>
    <tr class="flt">${BCOLS.map(([k, tp]) => `<th>${fc(k, tp)}</th>`).join("")}<th><button class="sm" id="bfClear" title="Clear all filters">✕ Clear</button></th></tr></thead><tbody id="btb"></tbody><tfoot id="btf"></tfoot></table>`;
  $("#tbl").querySelectorAll("[data-bf]").forEach(el => el[el.tagName === "SELECT" ? "onchange" : "oninput"] = () => { BF[el.dataset.bf] = el.value; renderBills(); });
  $("#bfClear").onclick = () => { BF = {}; render(); };
  renderBills();
}
let BF = {};
const BCOLS = [["receipt_no", "text"], ["date", "text"], ["trip", "sel"], ["description", "text"], ["category", "sel"], ["person", "sel"], ["head", "sel"], ["country", "sel"], ["amount", "num"], ["bill", "sel"], ["remarks", "text"]];
const BSEL = new Set(BCOLS.filter(c => c[1] === "sel").map(c => c[0]));
const bval = (r, k) => k === "trip" ? (r.trip_code || "– no trip –") : k === "bill" ? (r.attachments.length ? "with photo" : "no photo") : k === "date" ? dmy(r.date) : (r[k] ?? "");
function bmatch(r) {
  for (const [k, v] of Object.entries(BF)) {
    if (!v) continue;
    if (k === "amount") {
      const m = v.replace(/\s/g, "").replace(",", ".").match(/^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)$/); if (!m) continue;
      const x = r.amount_cents, n = Math.round(Number(m[2]) * 100), op = m[1] || ">=";
      if (!({">=": x >= n, "<=": x <= n, ">": x > n, "<": x < n, "=": x === n})[op]) return false;
    } else if (BSEL.has(k)) { if (String(bval(r, k)) !== v) return false; }
    else if (!String(bval(r, k)).toLowerCase().includes(v.toLowerCase())) return false;
  }
  return true;
}
function renderCards(rows, del, filtered) {
  const t = totals(rows), curs = sortCurs(t);
  const heads = {}; rows.forEach(r => { heads[r.head] = heads[r.head] || {}; heads[r.head][r.currency] = (heads[r.head][r.currency] || 0) + r.amount_cents; });
  const noPic = rows.filter(r => !r.attachments.length).length;
  $("#cards").innerHTML = del ? `<div class="card"><div class="k">Deleted bills</div><div class="v">${rows.length}</div><div class="s">Not in any report. Restore if needed.</div></div>` :
    `<div class="card"${filtered ? ' style="border-color:var(--acc)"' : ""}><div class="k">Bills ${filtered ? "matching the filters" : "in range"}</div><div class="v">${rows.length}${filtered ? `<span class="hint" style="font-size:13px"> of ${ROWS.length}</span>` : ""}</div><div class="s">${$("#fFrom").value ? dmy($("#fFrom").value) : "start"} → ${$("#fTo").value ? dmy($("#fTo").value) : "today"}</div></div>` +
    (curs.length ? curs.map(c => `<div class="card"><div class="k">Total spent (${c})${filtered ? " · filtered" : ""}</div><div class="v">${fmt(t[c], c)}</div><div class="s">${rows.filter(r => r.currency === c).length} bills</div></div>`).join("")
      : `<div class="card"><div class="k">Total spent</div><div class="v">–</div></div>`) +
    (Object.keys(heads).length ? `<div class="card"><div class="k">By expense column</div>${Object.entries(heads).map(([h, v]) => `<div class="s"><b style="color:var(--ink)">${esc(h)}</b>: ${Object.entries(v).map(([c, x]) => fmt(x, c)).join(" + ")}</div>`).join("")}</div>` : "") +
    (noPic ? `<div class="card" style="border-color:var(--bad)"><div class="k">Without photo</div><div class="v" style="color:var(--bad)">${noPic}</div><div class="s">Add the bill photo before export</div></div>` : "");
}
function renderBills() {
  const del = $("#fDel").checked, FR = ROWS.filter(bmatch), filtered = FR.length !== ROWS.length, t = totals(FR), curs = sortCurs(t);
  renderCards(FR, del, filtered);
  $("#btf").innerHTML = curs.map(c => `<tr><td colspan="8">TOTAL ${c} (${FR.filter(r => r.currency === c).length} bills${filtered ? ", filtered" : ""})</td><td class="num">${fmt(t[c], c)}</td><td colspan="3"></td></tr>`).join("");
  $("#btb").innerHTML = (FR.length ? "" : `<tr><td colspan="12" class="empty">No bill matches these filters.</td></tr>`) +
    FR.map(r => `<tr><td class="rno">${esc(r.receipt_no)}</td><td>${dmy(r.date)}</td><td>${r.trip_code ? `<span class="trip" title="${esc(r.trip_site)}">${esc(r.trip_code)}</span>` : '<span class="hint">–</span>'}</td><td>${esc(r.description)}</td><td>${esc(r.category)}</td><td>${esc(r.person)}</td>
      <td><span class="tag">${esc(r.head)}</span></td><td>${esc(r.country)}</td><td class="num"><b>${fmt(r.amount_cents, r.currency)}</b></td>
      <td class="thumbs">${r.attachments.map(a => a.kind === "pdf" ? `<span class="pdfb" data-f="${esc(a.file)}">PDF</span>` : `<img src="/file/${esc(a.file)}" data-f="${esc(a.file)}" loading="lazy">`).join("") || '<span class="miss">no photo</span>'}</td>
      <td style="max-width:260px">${esc(r.remarks)}</td>
      <td style="white-space:nowrap">${del ? `<button class="sm" data-r="${r.id}">Restore</button>` : `<button class="sm" data-e="${r.id}">Edit</button> <button class="sm dang" data-d="${r.id}">Delete</button>`}</td></tr>`).join("");
  $("#btb").querySelectorAll("[data-f]").forEach(x => x.onclick = () => window.open("/file/" + x.dataset.f, "_blank"));
  $("#btb").querySelectorAll("[data-e]").forEach(x => x.onclick = () => openBill(ROWS.find(r => r.id == x.dataset.e)));
  $("#btb").querySelectorAll("[data-d]").forEach(x => x.onclick = async () => {
    const r = ROWS.find(r => r.id == x.dataset.d);
    if (!confirm(`Delete bill ${r.receipt_no} (${fmt(r.amount_cents, r.currency)})?\nIt is removed from reports. You can restore it with "Show deleted". Its number is not reused.`)) return;
    await api("/api/expenses/" + r.id, {method: "DELETE"}); toast(`${r.receipt_no} deleted`); load();
  });
  $("#btb").querySelectorAll("[data-r]").forEach(x => x.onclick = async () => { await api(`/api/expenses/${x.dataset.r}/restore`, {method: "POST", body: {}}); toast("Restored"); load(); });
}

// ------------------------------------------------------------ bill form
const L = () => S.learn;
function defaultHead(desc, cat, country) {
  if (L().desc_head && L().desc_head[desc]) return L().desc_head[desc];
  if (cat && L().cat_head[cat]) return L().cat_head[cat];
  return "Food / Others";
}
function setAmtFmt() {
  const v = $("#eAmt").value.replace(/,/g, "").trim(), cur = $("#eCur").value;
  if (!v) return $("#eAmtFmt").textContent = "";
  const n = Number(v);
  $("#eAmtFmt").textContent = isFinite(n) && n > 0 ? fmt(Math.round(n * 100), cur) : "⚠ not a valid amount";
  $("#eAmtFmt").style.color = isFinite(n) && n > 0 ? "" : "var(--bad)";
}
function openBill(r) {
  EDIT = r || null; FILES = []; REMOVE = []; showErr("#billErr");
  const last = S.last || {};
  $("#billTitle").textContent = r ? `Edit bill ${r.receipt_no}` : "New bill";
  const manual = S.profile.rno_mode !== "auto";   // Settings → Bill number
  $("#billNo").value = r ? r.receipt_no : (manual ? "" : S.next_receipt); $("#billNo").placeholder = r || !manual ? "" : `automatic: ${S.next_receipt}`;
  $("#billNo").readOnly = !manual;
  $("#billNoNote").textContent = !manual ? (r ? "" : "(given automatically when you save)") : r ? "type a new number to change it – every bill has its own number" : `type the bill's number, or leave empty for ${S.next_receipt}`;
  $("#eDate").value = r ? r.date : (last.date || today());
  TRIP_TOUCHED = !!r; fillBillTrip(r ? (r.trip_id || "") : null);
  $("#eHead").innerHTML = S.heads.map(h => `<option>${esc(h)}</option>`).join("");
  $("#eCur").innerHTML = Object.keys(S.currencies).sort().map(c => `<option value="${c}">${c} (${esc(S.currencies[c].sym)})</option>`).join("");
  const country = r ? r.country : (last.country || S.profile.home_country);
  combo($("#eDesc"), "description", r ? r.description : "", v => {
    const c = L().desc_cat[v]; if (c) $("#eCat").set(c);
    $("#eHead").value = defaultHead(v, $("#eCat").get());
  });
  combo($("#eCat"), "category", r ? r.category : "", v => $("#eHead").value = defaultHead($("#eDesc").get(), v));
  combo($("#ePerson"), "person", r ? r.person : (last.person || "SINGLE"));
  combo($("#ePay"), "payment", r ? r.payment : (last.payment || ""));
  S.lists.country = Object.keys(S.countries).sort().map(v => ({v}));
  combo($("#eCountry"), "country", country, v => { if (S.countries[v]) { $("#eCur").value = S.countries[v]; setAmtFmt(); } });
  $("#eCur").value = r ? r.currency : (last.currency || S.countries[country] || S.profile.home_currency);
  $("#eHead").value = r ? r.head : "Food / Others";
  $("#eAmt").value = r ? (r.amount_cents / 100).toFixed(dec(r.currency)) : "";
  $("#eRem").value = r ? r.remarks || "" : "";
  setAmtFmt(); renderPrev();
  RD = {amt: !!r, date: !!r, seq: RD.seq + 1}; $("#eRead").textContent = ""; document.querySelectorAll("#mBill .autofill").forEach(e => e.classList.remove("autofill"));
  $("#mBill").classList.add("on"); setTimeout(() => (r ? $("#eAmt") : $("#eDesc select")).focus(), 50);
}
$("#eAmt").oninput = () => { RD.amt = true; $("#eAmt").classList.remove("autofill"); setAmtFmt(); };
$("#eCur").onchange = () => { RD.amt = true; setAmtFmt(); };
$("#eDate").addEventListener("input", () => { RD.date = true; $("#eDate").classList.remove("autofill"); });
// ---- read amount / date / currency / bill no from the attached bill (new bills only; never overwrites what you typed)
let RD = {amt: false, date: false, seq: 0};
async function checkDup(f) {   // every added file (new + edit): same file already on another bill?
  try { f.dup = await api("/api/filedup", {method: "POST", body: {data: f.data, eid: EDIT ? EDIT.id : null}}); } catch (e) { f.dup = []; }
  showDup();
}
function showDup() {
  const t = FILES.filter(f => (f.dup || []).length).map(f => `${f.name} is already saved as ${f.dup.map(dupTxt).join(" and ")}`);
  $("#eDup").textContent = t.length ? "⛔ SAME FILE: " + t.join(" · ") + " – remove it (×) if it is the same bill" : "";
}
const dupTxt = d => `${d.receipt_no} (${dmy(d.date)}, ${d.description}, ${fmt(d.amount_cents, d.currency)}${d.deleted ? ", deleted bill" : ""})`;
async function readBill(f) {
  const my = RD.seq; if (EDIT || (RD.amt && RD.date)) return;
  const st = (t, bad) => { $("#eRead").textContent = t; $("#eRead").style.color = bad ? "var(--bad)" : ""; };
  st(`🔍 reading ${f.name}…`);
  let r; try { r = await api("/api/detect", {method: "POST", body: {name: f.name, data: f.data}}); }
  catch (e) { if (my === RD.seq) st("⚠ could not read the bill – type the amount", 1); return; }
  if (my !== RD.seq || EDIT) return;   // form closed / another bill opened meanwhile
  const got = [], mark = el => el.classList.add("autofill");
  if (r.amount && !RD.amt) {
    const curOk = r.currency && S.currencies[r.currency]; if (curOk) $("#eCur").value = r.currency;
    $("#eAmt").value = r.amount; RD.amt = true; mark($("#eAmt")); setAmtFmt(); got.push(curOk ? "amount + currency" : `amount (⚠ currency not on the bill – check ${$("#eCur").value})`);
  }
  if (r.date && !RD.date) { $("#eDate").value = r.date; RD.date = true; mark($("#eDate")); fillBillTrip(TRIP_TOUCHED ? $("#eTrip").value : null); got.push("date"); }
  if (!$("#eDesc").get()) {
    const x = {desc: "", cat: $("#eCat").get()}; bxGuess(x, r.text || "");
    if (x.desc) { $("#eDesc").set(x.desc); if (x.cat) $("#eCat").set(x.cat); $("#eHead").value = defaultHead(x.desc, $("#eCat").get()); got.push("description"); }
  }
  if (got.length) st(`✔ read from bill: ${got.join(", ")} – please check (yellow = filled automatically)`);
  else if (!RD.amt) st("⚠ amount not found in this bill – type it", 1);
  else st("");
}
let TRIP_TOUCHED = false;
function fillBillTrip(val) {  // val null = pick the trip that covers the bill date
  const d = $("#eDate").value, auto = tripOn(d);
  if (val === null) val = auto ? auto.id : "";
  $("#eTrip").innerHTML = `<option value="">No trip (HQ / local)</option>` + (S.trips || []).map(t => `<option value="${t.id}">${esc(tripName(t))}</option>`).join("") + `<option value="__new">✚ New trip…</option>`;
  $("#eTrip").value = String(val);
  const sel = (S.trips || []).find(t => t.id == $("#eTrip").value);
  const out = sel && (d < sel.start || d > tEnd(sel));
  $("#eTripHint").textContent = out ? "⚠ bill date is outside this trip – on save you can extend the trip" : (auto && !TRIP_TOUCHED ? "picked from the bill date" : "");
  $("#eTripHint").style.color = out ? "var(--bad)" : "";
}
$("#eDate").addEventListener("change", () => fillBillTrip(TRIP_TOUCHED ? $("#eTrip").value : null));
$("#eTrip").onchange = () => {
  if ($("#eTrip").value === "__new") { fillBillTrip(""); openTrip(null, $("#eDate").value); return; }
  TRIP_TOUCHED = true; fillBillTrip($("#eTrip").value);
};
function renderPrev() {
  const old = EDIT ? EDIT.attachments.filter(a => !REMOVE.includes(a.id)) : [];
  // full-size preview like "Many bills": PDF shown inside the page, photo large (click = open in its own window)
  const pv = (isPdf, url) => isPdf ? `<iframe src="${url}#view=FitH"></iframe>` : `<img class="pv" src="${url}" onclick="window.open(this.src)">`;
  $("#prev").innerHTML = old.map(a => `<div>${pv(a.kind === "pdf", "/file/" + esc(a.file))}<button data-ro="${a.id}" title="Remove">×</button></div>`).join("") +
    FILES.map((f, i) => `<div>${pv(f.type === "application/pdf", f.url || f.data)}<button data-rn="${i}" title="Remove">×</button></div>`).join("");
  $("#prev").querySelectorAll("[data-ro]").forEach(b => b.onclick = () => { REMOVE.push(+b.dataset.ro); renderPrev(); });
  $("#prev").querySelectorAll("[data-rn]").forEach(b => b.onclick = () => { FILES.splice(+b.dataset.rn, 1); renderPrev(); });
  showDup();
}
function addFiles(list) {
  [...list].forEach(f => {
    if (!/^image\/|application\/pdf/.test(f.type) && !/\.(pdf|jpe?g|png|heic|webp)$/i.test(f.name)) return toast(`${f.name}: only photos or PDF`, 1);
    const rd = new FileReader(); rd.onload = () => { const nf = {name: f.name || "pasted.png", type: f.type, data: rd.result, url: URL.createObjectURL(f)}; FILES.push(nf); renderPrev(); checkDup(nf); readBill(nf); }; rd.readAsDataURL(f);
  });
}
const drop = $("#drop");
drop.onclick = () => $("#eFiles").click();
$("#eFiles").onchange = e => { addFiles(e.target.files); e.target.value = ""; };
drop.ondragover = e => { e.preventDefault(); drop.classList.add("hot"); };
drop.ondragleave = () => drop.classList.remove("hot");
drop.ondrop = e => { e.preventDefault(); drop.classList.remove("hot"); addFiles(e.dataTransfer.files); };
document.addEventListener("paste", e => { if ($("#mBill").classList.contains("on") && e.clipboardData.files.length) { addFiles(e.clipboardData.files); e.preventDefault(); } });

// amount as typed -> plain "12345.67" (same rule as the phone parseAmt and the server norm_amount): 10,000 · 1,00,000 = thousands, 10,5 = decimal; "" = invalid
function normAmt(v) {
  let s = String(v).replace(/[\s'’]/g, ""); if (!s) return "";
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (lc >= 0) s = /^\d{1,3}(,\d{2,3})*,\d{3}$/.test(s) ? s.replace(/,/g, "") : (s.split(",").length === 2 ? s.replace(",", ".") : s);
  else if (s.split(".").length > 2 && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  return /^\d+(\.\d+)?$/.test(s) ? s : "";
}
async function saveBill(next) {
  showErr("#billErr");
  const b = {date: $("#eDate").value, description: $("#eDesc").get().trim(), category: $("#eCat").get(), person: $("#ePerson").get(),
             head: $("#eHead").value, country: $("#eCountry").get(), currency: $("#eCur").value, amount: normAmt($("#eAmt").value),
             payment: $("#ePay").get(), remarks: $("#eRem").value.trim(), receipt_no: $("#billNo").readOnly ? "" : $("#billNo").value.trim(), files: FILES, remove_attachments: REMOVE, trip_id: $("#eTrip").value || null};
  try {
    if (!b.date) throw new Error("Please enter the date");
    if (!b.description) throw new Error("Please choose a description");
    if (!b.amount || !(Number(b.amount) > 0)) throw new Error("Please enter a valid amount");
    const d = dec(b.currency), parts = b.amount.split(".");
    if (parts[1] && parts[1].length > d) throw new Error(`${b.currency} amounts have ${d} decimals`);
    if (b.date > today() && !confirm("The date is in the future. Save anyway?")) return;
    { const st = (S.trips || []).find(t => t.id == b.trip_id);   // bill outside its trip -> offer to stretch the trip (trips often last longer than planned)
      if (st && (b.date < st.start || b.date > tEnd(st))) {
        const ns = b.date < st.start ? b.date : st.start, ne = st.end && b.date > st.end ? b.date : st.end;
        if (!confirm(`The bill date ${dmy(b.date)} is outside trip ${st.code} (${dmy(st.start)} – ${tEndTxt(st)}).\n\nOK = extend the trip to ${dmy(ns)} – ${ne ? dmy(ne) : "open"}\nCancel = go back and change the bill`)) return;
        await api("/api/trips/" + st.id, {method: "POST", body: {site: st.site, start: ns, end: ne || "", purpose: st.purpose || ""}}); S = await api("/api/state");
      } }
    const left = (EDIT ? EDIT.attachments.filter(a => !REMOVE.includes(a.id)).length : 0) + FILES.length;
    if (!left && !confirm("No bill photo attached. Save without photo?")) return;
    const same = FILES.filter(f => (f.dup || []).length);
    if (same.length && !confirm(`SAME FILE ALREADY SAVED:\n${same.map(f => `${f.name} → ${f.dup.map(dupTxt).join(", ")}`).join("\n")}\n\nOK = save anyway (it is a different bill) · Cancel = go back`)) return;
    const cents = Math.round(Number(b.amount) * 100);
    const all = await api("/api/expenses?" + new URLSearchParams({from: b.date, to: b.date}));
    const dup = all.find(x => x.amount_cents === cents && x.currency === b.currency && (!EDIT || x.id !== EDIT.id));
    if (dup && !confirm(`Possible duplicate: ${dup.receipt_no} on ${dmy(dup.date)} is also ${fmt(cents, b.currency)} (${dup.description}).\nSave anyway?`)) return;
    $("#bSave").disabled = $("#bSaveNext").disabled = true;
    const res = EDIT ? await api("/api/expenses/" + EDIT.id, {method: "POST", body: b}) : await api("/api/expenses", {method: "POST", body: b});
    toast(`${res.receipt_no} saved – ${fmt(cents, b.currency)}`);
    S = await api("/api/state");
    await load();
    if (next) openBill(null); else $("#mBill").classList.remove("on");
  } catch (e) { showErr("#billErr", e); }
  finally { $("#bSave").disabled = $("#bSaveNext").disabled = false; }
}
$("#bSave").onclick = () => saveBill(false);
$("#bSaveNext").onclick = () => saveBill(true);
$("#bBillCancel").onclick = () => { if ((FILES.length || $("#eAmt").value) && !EDIT && !confirm("Discard this bill?")) return; $("#mBill").classList.remove("on"); };
$("#bNew").onclick = () => openBill(null);
// ------------------------------------------------------------ many bills at once (amount + date read from the bill, user checks against the preview)
let BX = [];
$("#bBatch").onclick = () => $("#bBatchF").click();
$("#bxAdd").onclick = () => $("#bBatchF").click();
$("#bBatchF").onchange = async e => {
  const fs = [...e.target.files]; e.target.value = ""; if (!fs.length) return;
  const last = S.last || {}, cur0 = last.currency || S.profile.home_currency;
  for (const f of fs) {
    const data = await new Promise(res => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(f); });
    BX.push({id: Math.random().toString(36).slice(2), name: f.name, type: f.type || (/\.pdf$/i.test(f.name) ? "application/pdf" : "image/jpeg"),
             data, url: URL.createObjectURL(f), amount: "", date: "", cur: cur0, desc: "", cat: "", trip: "", st: "reading…"});
  }
  $("#mBatch").classList.add("on"); bxDraw();
  const todo = BX.filter(x => x.st === "reading…"); let done = 0;
  todo.forEach((x, i) => { x.st = `waiting… (${i + 1} of ${todo.length}; photos take a few seconds each)`; bxRow(x); });
  const one = async x => {
    x.st = "reading…"; bxRow(x);
    try { const r = await api("/api/detect", {method: "POST", body: {name: x.name, data: x.data}});
          x.amount = x.amount || r.amount; x.date = x.date || r.date || "";
          const curOk = r.currency && S.currencies[r.currency]; if (curOk) x.cur = r.currency;
          bxGuess(x, r.text || "");
          if (!x.tripTouched) { const t = tripOn(x.date); x.trip = t ? String(t.id) : ""; }
          x.dup = r.dup || [];
          x.st = (x.dup.length ? `⛔ THIS FILE IS ALREADY SAVED as ${x.dup.map(dupTxt).join(" and ")} – remove it if it is the same bill · ` : "") +
                 (r.amount ? "amount read – please check" : "⚠ amount not found – type it") + (curOk ? "" : ` · ⚠ currency not on the bill – check (${x.cur})`); }
    catch (er) { x.st = "⚠ could not read – type it"; }
    done++; bxRow(x);
  };
  const q = [...todo];   // 3 bills read at the same time
  await Promise.all([0, 1, 2].map(async () => { while (q.length) await one(q.shift()); }));
};
const BX_KW = [   // keyword in the bill -> description + identifier (only used if both exist in your lists)
  ["EXTRA LUGGAGE", "TRAVEL", /excess baggage|extra (luggage|baggage)|bagaglio/], ["FLIGHT", "TRAVEL", /flight|airline|air ?india|indigo|vistara|akasa|spicejet|ryanair|lufthansa|easyjet|ita airways|boarding|\bpnr\b/],
  ["TRAIN", "TRAVEL", /train|irctc|railway|trenitalia|italo|bahn|\bsncf\b/], ["BUS", "TRAVEL", /\bbus\b|redbus|flixbus|autobus|metro/],
  ["TAXI", "TRAVEL", /taxi|uber|\bola\b|rapido|\bcab\b|free ?now|bolt\b/], ["TOLL", "TRAVEL", /\btoll|fastag|autostrad|pedaggio|maut/],
  ["PARKING", "TRAVEL", /parking|parcheggio|parkhaus/], ["FUEL", "FUEL", /petrol|diesel|\bfuel|benzina|carburant|indian oil|bharat petroleum|hpcl|\bshell\b|\beni\b|\besso\b|\bq8\b/],
  ["TAX AT HOTEL", "ACCOMMODATION", /city tax|tassa di soggiorno|tourist tax|kurtaxe/], ["HOTEL", "ACCOMMODATION", /hotel|albergo|\broom\b|camera|booking\.com|airbnb|lodg|check.?in/],
  ["SIMCARD EXPENSE", "COMMUNICATION", /sim ?card|recharge|airtel|\bjio\b|vodafone|\btim\b|wind ?tre|iliad/],
  ["COOKING THINGS", "GROCERIES", /grocer|supermarket|supermercato|conad|\bcoop\b|esselunga|lidl|carrefour|spar\b|big ?basket|blinkit|zepto|dmart|eurospin|pam\b/],
  ["DRINKS", "FOOD", /\bbeer|birra|\bwine|vino\b|cocktail/],
  ["MEAL", "FOOD", /restaurant|ristorante|trattoria|osteria|pizzeria|pizza|cafe|caff[eè]|\bbar\b|food|swiggy|zomato|deliveroo|glovo|\bmeal|coperto|burger|panin|kebab|bistro|hotel.*restaurant/]];
function bxGuess(x, txt) {
  const t = txt.toLowerCase(), has = (k, v) => (S.lists[k] || []).some(o => o.v === v);
  for (const [d0, c, re] of BX_KW) if (re.test(t)) {
    let d = d0;
    if (d === "MEAL") { const h = +((t.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/) || [])[1] ?? 13); d = h < 11 ? "BREAKFAST" : h < 16 ? "LUNCH" : "DINNER"; }
    if (!x.desc && has("description", d)) x.desc = d;
    if (!x.cat && has("category", c)) x.cat = c;
    break;
  }
  if (x.desc && !x.cat) x.cat = L().desc_cat[x.desc] || "";
}
function bxDraw() {
  const opt = (k, v) => `<option value="">– choose –</option>` + (S.lists[k] || []).map(o => `<option${o.v === v ? " selected" : ""}>${esc(o.v)}</option>`).join("");
  $("#bxCount").textContent = `${BX.length} file(s)`;
  $("#bxList").innerHTML = BX.map((x, i) => `<div data-id="${x.id}" style="display:flex;gap:12px;border-bottom:1px solid var(--line,#ddd);padding:10px 0">
    <div style="flex:0 0 55%;height:440px;overflow:auto">${[x, ...(x.extra || [])].map((f, j) => (j ? `<div style="margin-top:6px"><b>+ ${esc(f.name)}</b> <button data-sep="${j - 1}">⤵ Separate</button></div>` : "") +
        (/pdf/.test(f.type) ? `<iframe src="${f.url}#view=FitH" style="width:100%;height:${x.extra && x.extra.length ? 400 : 438}px;border:1px solid #ccc"></iframe>`
        : `<img src="${f.url}" style="max-width:100%;max-height:${x.extra && x.extra.length ? 400 : 438}px;object-fit:contain;border:1px solid #ccc">`)).join("")}</div>
    <div style="flex:1;display:flex;flex-direction:column;gap:6px">
      ${i ? `<button data-merge style="align-self:flex-start" title="Same bill: this file is added as extra photo/PDF to the bill above">⤴ Join to bill above (same receipt)</button>` : ""}
      ${x.extra && x.extra.length ? `<span class="hint">${x.extra.length + 1} files in this bill</span>` : ""}
      <b>${i + 1}. ${esc(x.name)}</b><span class="hint" data-st>${esc(x.st)}</span>
      ${S.profile.rno_mode !== "auto" ? `<label>Receipt / bill number</label><input data-k="rno" value="${esc(x.rno || "")}" placeholder="empty = automatic (${esc(S.next_receipt)}, …)">` : ""}
      <label>Description (pick or type)</label><input data-k="desc" list="bxDL" value="${esc(x.desc)}" placeholder="type or pick">
      <label>Identifier (pick or type)</label><input data-k="cat" list="bxCL" value="${esc(x.cat)}" placeholder="type or pick">
      <label>Trip</label><select data-k="trip"><option value="">No trip (HQ / local)</option>${(S.trips || []).map(t => `<option value="${t.id}"${String(t.id) === x.trip ? " selected" : ""}>${esc(tripName(t))}</option>`).join("")}</select>
      <label>Amount</label><div style="display:flex;gap:6px"><input data-k="amount" value="${esc(x.amount)}" inputmode="decimal" style="flex:1 1 auto;min-width:140px;width:auto">
        <select data-k="cur" style="flex:0 0 100px;width:100px">${Object.keys(S.currencies).sort().map(c => `<option${c === x.cur ? " selected" : ""}>${c}</option>`).join("")}</select></div>
      <label>Remarks</label><input data-k="rem" value="${esc(x.rem || "")}">
      <label>Date</label><input type="date" data-k="date" value="${x.date}" max="${today()}">
      <button data-del style="align-self:flex-start">✕ Remove</button>
    </div></div>`).join("") + `<datalist id="bxDL">${(S.lists.description || []).map(o => `<option value="${esc(o.v)}">`).join("")}</datalist><datalist id="bxCL">${(S.lists.category || []).map(o => `<option value="${esc(o.v)}">`).join("")}</datalist>` || `<div class="hint">No files.</div>`;
}
function bxRow(x) {   // refresh one row after reading, without reloading the previews
  const row = document.querySelector(`#bxList [data-id="${x.id}"]`); if (!row) return;
  row.querySelector("[data-st]").textContent = x.st;
  for (const k of ["amount", "date", "cur", "desc", "cat", "trip"]) { const i = row.querySelector(`[data-k="${k}"]`); if (i !== document.activeElement) i.value = x[k]; }
}
$("#bxList").oninput = $("#bxList").onchange = e => {
  const row = e.target.closest("[data-id]"), k = e.target.dataset.k; if (!row || !k) return;
  const x = BX.find(y => y.id === row.dataset.id); x[k] = e.target.value;
  if (k === "desc") { const c = L().desc_cat[x.desc]; if (c) { x.cat = c; row.querySelector('[data-k="cat"]').value = c; } }
  if (k === "trip") x.tripTouched = true;
  if (k === "date" && !x.tripTouched) { const t = tripOn(x.date); x.trip = t ? String(t.id) : ""; row.querySelector('[data-k="trip"]').value = x.trip; }
};
$("#bxList").onclick = e => {
  const row = e.target.closest("[data-id]"); if (!row) return;
  const x = BX.find(y => y.id === row.dataset.id), i = BX.indexOf(x);
  if (e.target.matches("[data-merge]")) {   // join: this file (and its extras) become extra files of the bill above
    const up = BX[i - 1]; up.extra = [...(up.extra || []), {name: x.name, type: x.type, data: x.data, url: x.url}, ...(x.extra || [])];
    for (const k of ["amount", "date", "desc", "cat", "rem"]) if (!up[k] && x[k]) up[k] = x[k];
    BX.splice(i, 1); bxDraw();
  } else if (e.target.matches("[data-sep]")) {   // split an extra file back to its own bill
    const [f] = x.extra.splice(+e.target.dataset.sep, 1);
    BX.splice(i + 1, 0, {...f, id: Math.random().toString(36).slice(2), amount: "", date: x.date, cur: x.cur, desc: "", cat: "", trip: x.trip, st: "separated – fill in"}); bxDraw();
  } else if (e.target.matches("[data-del]")) {
    [x, ...(x.extra || [])].forEach(f => URL.revokeObjectURL(f.url)); BX = BX.filter(y => y !== x); bxDraw();
  }
};
$("#bxCancel").onclick = () => { if (BX.length && !confirm(`Discard ${BX.length} unsaved bill(s)?`)) return; BX.forEach(x => URL.revokeObjectURL(x.url)); BX = []; $("#mBatch").classList.remove("on"); };
$("#bxSave").onclick = async () => {
  showErr("#bxErr");
  const bad = BX.map((x, i) => [i + 1, !x.date ? "date" : !x.desc ? "description" : !x.cat ? "identifier" : !(Number(normAmt(x.amount)) > 0) ? "amount" : ""]).filter(b => b[1]);
  if (bad.length) return showErr("#bxErr", new Error("Please fill: " + bad.map(b => `#${b[0]} ${b[1]}`).join(", ")));
  if (BX.some(x => x.st.startsWith("reading"))) return showErr("#bxErr", new Error("Still reading bills – wait a moment"));
  const ds = BX.map(x => x.date).sort(), all = await api("/api/expenses?" + new URLSearchParams({from: "2000-01-01", to: "2099-12-31"}));
  const ct = x => Math.round(Number(normAmt(x.amount)) * 100), rn = x => (x.rno || "").trim().toUpperCase();
  const taken = BX.map((x, i) => { const n = rn(x); if (!n) return "";   // a number may be used once only – checked before anything is saved
    const old = all.find(r => r.receipt_no.toUpperCase() === n), twin = BX.findIndex((y, j) => j < i && rn(y) === n);
    return old ? `#${i + 1}: ${x.rno.trim()} is already used by a saved bill (${dmy(old.date)}, ${old.description})` : twin >= 0 ? `#${i + 1} and #${twin + 1}: same number ${x.rno.trim()}` : ""; }).filter(Boolean);
  if (taken.length) return showErr("#bxErr", new Error("Every bill needs its own number – " + taken.join(" · ")));
  const W = [];
  BX.forEach((x, i) => {
    if ((x.dup || []).length) W.push(`#${i + 1} ${x.name}: THIS FILE IS ALREADY SAVED as ${x.dup.map(dupTxt).join(" and ")}`);
    const r = all.find(r => r.date === x.date && r.currency === x.cur && r.amount_cents === ct(x));
    if (r) W.push(`#${i + 1} ${x.name}: same date + amount as saved ${r.receipt_no}`);
    BX.slice(0, i).forEach((y, j) => {
      const files = f => [f, ...(f.extra || [])].map(z => z.data);
      if (files(x).some(d => files(y).includes(d))) W.push(`#${i + 1} and #${j + 1}: same file twice in this batch`);
      else if (x.date === y.date && x.cur === y.cur && ct(x) === ct(y)) W.push(`#${i + 1} and #${j + 1}: same date + amount in this batch`);
    });
  });
  if (W.length && !confirm(`Possible duplicates:\n${W.join("\n")}\n\nOK = save all anyway · Cancel = go back (use ✕ Remove or ⤴ Join)`)) return;
  const last = S.last || {}; $("#bxSave").disabled = true; let n = 0;
  try {
    for (const x of [...BX]) {
      const t = x.trip ? {id: x.trip} : null;
      const r = await api("/api/expenses", {method: "POST", body: {date: x.date, description: x.desc, category: x.cat, person: last.person || "SINGLE",
        head: defaultHead(x.desc, x.cat), country: last.country || S.profile.home_country, currency: x.cur, amount: normAmt(x.amount),
        payment: last.payment || "", remarks: (x.rem || "").trim(), receipt_no: (x.rno || "").trim(), files: [x, ...(x.extra || [])].map(f => ({name: f.name, type: f.type, data: f.data})), remove_attachments: [], trip_id: t ? t.id : null}});
      n++; URL.revokeObjectURL(x.url); BX = BX.filter(y => y !== x); x.no = r.receipt_no;
    }
  } catch (er) { showErr("#bxErr", er); }
  finally {   // widen the list filter so the saved bills are visible (they are often from older months)
    $("#bxSave").disabled = false; S = await api("/api/state");
    if (n) { if ($("#fFrom").value && ds[0] < $("#fFrom").value) $("#fFrom").value = ds[0];
             if ($("#fTo").value && ds[ds.length - 1] > $("#fTo").value) $("#fTo").value = ds[ds.length - 1]; }
    await load(); toast(`${n} bill(s) saved – list shows ${dmy($("#fFrom").value || ds[0])} to ${dmy($("#fTo").value || ds[ds.length - 1])}`); }
  if (!BX.length) $("#mBatch").classList.remove("on"); else bxDraw();
};
$("#bPhone").onclick = () => $("#bPhoneF").click();
$("#bPhoneF").onchange = async e => {   // PDF from Alpex mobile -> own bills + photos; same bill again = update, never a duplicate
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const data = await new Promise(res => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(f); });
  try {
    const r = await api("/api/phone/import", {method: "POST", body: {name: f.name, data}});
    S = await api("/api/state"); fillTripFilter(); await load();
    const L = (t, a) => a.length ? `\n${t}: ${a.length} (${a.slice(0, 12).join(", ")}${a.length > 12 ? " …" : ""})` : "";
    alert(`Imported from the phone – ${f.name}\nPeriod ${r.from} to ${r.to}, bills in file: ${money(r.totals)}` + L("New bills", r.added) + L("Changed on the phone, updated", r.updated) +
          `\nAlready here, unchanged: ${r.same}` + L("Restored", r.restored) + L("Deleted on the phone, deleted here", r.deleted) + L("New trips", r.trips) + `\nPhotos added: ${r.photos}`);
  } catch (er) { alert(er.message); }
};

// ------------------------------------------------------------ export
async function exportPreview() {
  const rows = await api("/api/expenses?" + new URLSearchParams({from: $("#xFrom").value, to: $("#xTo").value, trip: $("#xTrip").value}));
  const t = totals(rows), home = S.profile.home_currency, noPic = rows.filter(r => !r.attachments.length);
  $("#xPrev").innerHTML = `<div class="card" style="min-width:auto"><b>${rows.length} bills</b> in this range. ` +
    (Object.keys(t).map(c => `Total ${c}: <b>${fmt(t[c], c)}</b>`).join(" · ") || "") +
    (noPic.length ? `<div class="miss">⚠ ${noPic.length} bill(s) without photo: ${noPic.map(r => r.receipt_no).join(", ")}</div>` : "") + "</div>";
  const foreign = Object.keys(t).filter(c => c !== home), typed = {};
  document.querySelectorAll("[data-rate]").forEach(i => typed[i.dataset.rate] = i.value);   // keep rates the user already typed
  $("#xRates").innerHTML = foreign.length ? `<label>Optional: exchange rate to ${home} (fill all to get a converted ${home} total – leave empty to report in bill currency)</label>` +
    foreign.map(c => `<div class="rate">1 ${c} = <input data-rate="${c}" inputmode="decimal" placeholder="e.g. 98.50" value="${esc(typed[c] || "")}"> ${home}</div>`).join("") : "";
  return rows.length;
}
function openExport(trip) {
  $("#xTrip").innerHTML = `<option value="">All bills in the dates</option><option value="none">Only bills without trip</option>` + (S.trips || []).map(t => `<option value="${t.id}">Only trip ${esc(tripName(t))}</option>`).join("");
  $("#xTrip").value = trip ? String(trip.id) : "";
  $("#xFrom").value = trip ? trip.start : $("#fFrom").value; $("#xTo").value = trip ? (trip.end || today()) : $("#fTo").value; $("#xSub").value = today();
  $("#xPurpose").value = trip ? `${trip.site}${trip.purpose ? " – " + trip.purpose : ""} (${trip.code})` : (S.profile.purpose || "");
  showErr("#xErr"); exportPreview(); $("#mExport").classList.add("on");
}
$("#bExport").onclick = () => openExport(null);
$("#xTrip").onchange = () => { const t = (S.trips || []).find(x => x.id == $("#xTrip").value); if (t) { $("#xFrom").value = t.start; $("#xTo").value = t.end || today(); } exportPreview(); };
["#xFrom", "#xTo"].forEach(id => $(id).onchange = exportPreview);
async function doExport(kind) {
  showErr("#xErr");
  try {
    if ($("#xFrom").value && $("#xTo").value && $("#xFrom").value > $("#xTo").value) throw new Error("From date is after To date");
    const n = await exportPreview(); if (!n) throw new Error("No bills in this date range");
    const rates = {}; let bad = false;
    document.querySelectorAll("[data-rate]").forEach(i => { const v = i.value.replace(",", ".").trim(); if (v) { if (!(Number(v) > 0)) bad = true; rates[i.dataset.rate] = v; } });
    if (bad) throw new Error("An exchange rate is not a valid number");
    const filled = Object.keys(rates).length, need = document.querySelectorAll("[data-rate]").length;
    if (filled && filled < need) throw new Error("Fill every exchange rate, or leave all empty");
    const btn = kind === "pdf" ? $("#bPdf") : $("#bXlsx"); btn.disabled = true; btn.textContent = "Creating…";
    const u = new URLSearchParams({from: $("#xFrom").value, to: $("#xTo").value, subdate: $("#xSub").value, purpose: $("#xPurpose").value, rates: JSON.stringify(rates),
                                     trip: $("#xTrip").value});
    const r = await fetch(`/export/${kind}?` + u);
    btn.disabled = false; btn.textContent = kind === "pdf" ? "Export PDF" : "Export Excel";
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Export failed");
    const blob = await r.blob(), cd = r.headers.get("Content-Disposition") || "";
    const name = decodeURIComponent((cd.match(/filename\*=UTF-8''(.+)$/) || [])[1] || `report.${kind}`);
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    S.profile.purpose = $("#xPurpose").value;
    toast(`${name} created – also saved in ${decodeURIComponent(r.headers.get("X-Saved-To") || "Exports")}`);
  } catch (e) { showErr("#xErr", e); $("#bPdf").disabled = $("#bXlsx").disabled = false; $("#bPdf").textContent = "Export PDF"; $("#bXlsx").textContent = "Export Excel"; }
}
$("#bPdf").onclick = () => doExport("pdf");
$("#bXlsx").onclick = () => doExport("xlsx");
$("#bXCancel").onclick = () => $("#mExport").classList.remove("on");
$("#bOpenExp").onclick = () => api("/api/open-exports", {method: "POST", body: {}});

// ------------------------------------------------------------ trips page
function rangeTrips() {  // trips that overlap the From/To filter
  const f = $("#fFrom").value || "0000", t = $("#fTo").value || "9999";
  return (S.trips || []).filter(x => tEnd(x) >= f && x.start <= t).sort((a, b) => a.start.localeCompare(b.start));
}
function renderTrips() {
  const trips = rangeTrips(), by = sumBy(ROWS, r => r.trip_id || 0), cnt = {};
  ROWS.forEach(r => cnt[r.trip_id || 0] = (cnt[r.trip_id || 0] || 0) + 1);
  const all = totals(ROWS), curs = sortCurs(all);
  const line = (t, id) => { const o = by[id] || {}, days = t ? tripDays(t) : 0;
    return `<tr><td class="rno">${t ? `<span class="trip">${esc(t.code)}</span>` : '<span class="hint">No trip</span>'}</td>
      <td><b>${esc(t ? t.site : "HQ / local")}</b>${t && t.purpose ? `<div class="hint">${esc(t.purpose)}</div>` : ""}</td>
      <td>${t ? dmy(t.start) : ""}</td><td>${t ? (t.end ? dmy(t.end) : '<span class="trip">open</span>') : ""}</td><td class="num">${t ? days : ""}</td><td class="num">${cnt[id] || 0}</td>
      ${curs.map(c => `<td class="num"><b>${o[c] ? fmt(o[c], c) : "–"}</b>${o[c] && days ? `<div class="hint">${fmt(Math.round(o[c] / days), c)} / day</div>` : ""}</td>`).join("")}
      <td style="white-space:nowrap">${t ? `<button class="sm" data-tb="${t.id}">Bills</button> <button class="sm" data-tx="${t.id}">Export</button> <button class="sm" data-te="${t.id}">Edit</button>` : (cnt[0] ? `<button class="sm" data-tb="none">Bills</button>` : "")}</td></tr>`; };
  const tripIds = new Set(trips.map(t => t.id)); ROWS.forEach(r => { if (r.trip_id && !tripIds.has(r.trip_id)) { const t = S.trips.find(x => x.id === r.trip_id); if (t) { trips.push(t); tripIds.add(t.id); } } });
  $("#pTrips").innerHTML = `<div class="cards">
      <div class="card"><div class="k">Trips in range</div><div class="v">${trips.length}</div><div class="s">${trips.reduce((a, t) => a + tripDays(t), 0)} days on site</div></div>
      ${curs.map(c => { const tr = ROWS.filter(r => r.trip_id && r.currency === c), onT = tr.reduce((a, r) => a + r.amount_cents, 0), nT = new Set(tr.map(r => r.trip_id)).size;
        return `<div class="card"><div class="k">Spent on trips (${c})</div><div class="v">${fmt(onT, c)}</div><div class="s">${nT ? `avg ${fmt(Math.round(onT / nT), c)} per trip (${nT} trip${nT > 1 ? "s" : ""}) · ` : ""}HQ / local ${fmt(all[c] - onT, c)}</div></div>`; }).join("")}</div>` +
    (trips.length || cnt[0] ? `<table class="list"><thead><tr><th>Trip No</th><th>Site / purpose</th><th>From</th><th>To</th><th class="num">Days</th><th class="num">Bills</th>${curs.map(c => `<th class="num">Spent ${c}</th>`).join("")}<th></th></tr></thead><tbody>
      ${trips.map(t => line(t, t.id)).join("")}${cnt[0] ? line(null, 0) : ""}</tbody>
      <tfoot><tr><td colspan="5">TOTAL (same as the expense sheet)</td><td class="num">${ROWS.length}</td>${curs.map(c => `<td class="num">${fmt(all[c], c)}</td>`).join("")}<td></td></tr></tfoot></table>`
      : `<div class="empty">No trips in this range. Click <b>＋ New trip</b> – e.g. Pune HQ → site, the day you leave until the day you are back.</div>`);
  $("#pTrips").querySelectorAll("[data-te]").forEach(b => b.onclick = () => openTrip(S.trips.find(t => t.id == b.dataset.te)));
  $("#pTrips").querySelectorAll("[data-tb]").forEach(b => b.onclick = () => { $("#fTrip").value = b.dataset.tb; document.querySelector('#tabs [data-v="bills"]').click(); load(); });
  $("#pTrips").querySelectorAll("[data-tx]").forEach(b => b.onclick = () => openExport(S.trips.find(t => t.id == b.dataset.tx)));
}

let TEDIT = null;
function openTrip(t, date) {
  TEDIT = t || null; showErr("#tripErr");
  $("#tripTitle").textContent = t ? `Edit trip ${t.code}` : "New trip";
  combo($("#tSite"), "site", t ? t.site : "");
  $("#tStart").value = t ? t.start : (date || today()); $("#tEnd").value = t ? (t.end || "") : "";
  $("#tOpen").checked = t ? !t.end : true; tOpenSync();   // a new trip starts open: the end date is set when you are back
  $("#tPurpose").value = t ? (t.purpose || "") : "";
  $("#bTripDel").style.display = t ? "" : "none";
  $("#mTrip").classList.add("on");
}
function tOpenSync() { const o = $("#tOpen").checked; $("#tEnd").disabled = o; if (o) $("#tEnd").value = ""; }
$("#tOpen").onchange = () => { tOpenSync(); if (!$("#tOpen").checked && !$("#tEnd").value) $("#tEnd").value = today() > $("#tStart").value ? today() : $("#tStart").value; };
$("#tEnd").onchange = () => { if ($("#tEnd").value) { $("#tOpen").checked = false; tOpenSync(); } };
$("#tStart").onchange = () => { if ($("#tEnd").value && $("#tEnd").value < $("#tStart").value) $("#tEnd").value = $("#tStart").value; };
async function afterTrip(res) {
  S = await api("/api/state"); fillTripFilter(); $("#mTrip").classList.remove("on");
  if ($("#mBill").classList.contains("on")) { TRIP_TOUCHED = true; fillBillTrip(res && res.id ? res.id : ""); }
  load();
}
$("#bTripSave").onclick = async () => {
  showErr("#tripErr");
  try {
    const b = {site: $("#tSite").get(), start: $("#tStart").value, end: $("#tOpen").checked ? "" : $("#tEnd").value, purpose: $("#tPurpose").value};
    if (!b.site) throw new Error("Choose the site (✚ Custom… to type a new one)");
    if (!$("#tOpen").checked && !b.end) throw new Error("Enter the end date, or tick “Still on the trip”");
    let res;
    try { res = await api(TEDIT ? "/api/trips/" + TEDIT.id : "/api/trips", {method: "POST", body: b}); }
    catch (e) {   // an older trip is still open -> offer to close it the day before this one starts
      const m = String(e.message || e); if (!m.startsWith("OPEN_TRIP|")) throw e;
      if (!confirm(m.slice(10))) return;
      res = await api(TEDIT ? "/api/trips/" + TEDIT.id : "/api/trips", {method: "POST", body: {...b, close_open: true}});
    }
    toast(`Trip ${res.code} saved${res.attached ? ` – ${res.attached} bill(s) in these dates added to it` : ""}${res.detached ? ` – ${res.detached} bill(s) outside the new dates removed from it` : ""}`);
    await afterTrip(res);
  } catch (e) { showErr("#tripErr", e); }
};
$("#bTripDel").onclick = async () => {
  if (!confirm(`Delete trip ${TEDIT.code}?\nIts bills are NOT deleted – they just become "No trip".`)) return;
  const res = await api("/api/trips/" + TEDIT.id, {method: "DELETE"}); toast(`Trip deleted – ${res.detached} bill(s) now without trip`); await afterTrip(null);
};
$("#bTripCancel").onclick = () => $("#mTrip").classList.remove("on");
$("#bNewTrip").onclick = () => openTrip(null);

// ------------------------------------------------------------ analysis page
let ACUR = null;
function hbars(items, cur, max) {  // one hue, sorted, value label at the end; hover = exact value + share
  const tot = items.reduce((a, x) => a + x.v, 0); max = max || Math.max(...items.map(x => x.v), 1);
  return `<div class="hb">${items.map(x => `<div class="row" title="${esc(x.l)}: ${fmt(x.v, cur)} (${tot ? (x.v * 100 / tot).toFixed(1) : 0} %)${x.t ? " · " + esc(x.t) : ""}">
    <div class="lb">${esc(x.l)}</div><div class="tr"><div class="fl" style="width:${(x.v * 100 / max).toFixed(2)}%"></div></div><div class="vl">${fmt(x.v, cur)}</div></div>`).join("")}</div>`;
}
let ANAMODE = "mine";
function renderAna() {
  if (!$("#anaBody")) {
    $("#pAna").innerHTML = `<div class="opt" style="margin-bottom:12px"><label><input type="radio" name="anam" value="mine" checked>My bills</label>
      <label><input type="radio" name="anam" value="team">Team / uploaded files (PDF · Excel)</label></div><div id="anaBody"></div>`;
    document.querySelectorAll("[name=anam]").forEach(r => r.onchange = () => { ANAMODE = r.value; renderAna(); });
  }
  return ANAMODE === "team" ? renderTeam() : renderMine();
}
function renderMine() {
  const base = ROWS.filter(bmatch), all = totals(base), curs = sortCurs(all);
  const active = Object.entries(BF).filter(([, v]) => v);
  const fnote = active.length ? `<div class="card" style="min-width:auto;border-color:var(--acc);margin-bottom:12px">Filters from the Bills table are applied: ${active.map(([k, v]) => `<span class="tag">${esc(k)}: ${esc(v)}</span>`).join(" ")}
      <button class="sm" id="aClr">✕ Clear filters</button> <span class="hint">${base.length} of ${ROWS.length} bills</span></div>` : "";
  if (!curs.length) { $("#anaBody").innerHTML = fnote + `<div class="empty">No bills in this range.</div>`; if ($("#aClr")) $("#aClr").onclick = () => { BF = {}; renderMine(); }; return; }
  if (!curs.includes(ACUR)) ACUR = curs.reduce((a, c) => (base.filter(r => r.currency === c).length > base.filter(r => r.currency === a).length ? c : a), curs[0]);
  const cur = ACUR, R = base.filter(r => r.currency === cur), T = all[cur];
  const grp = key => { const o = {}; R.forEach(r => { const k = key(r); o[k] = (o[k] || 0) + r.amount_cents; }); return Object.entries(o).map(([l, v]) => ({l, v})).sort((a, b) => b.v - a.v); };
  const trips = {}; R.forEach(r => { const k = r.trip_id || 0; trips[k] = trips[k] || {l: r.trip_code ? `${r.trip_code} · ${r.trip_site}` : "No trip (HQ / local)", v: 0, n: 0, t: r.trip_code ? `${dmy(r.trip_start)} – ${r.trip_end ? dmy(r.trip_end) : "open"}` : "", d: r.trip_code ? tripDays({start: r.trip_start, end: r.trip_end}) : 0}; trips[k].v += r.amount_cents; trips[k].n++; });
  const tl = Object.values(trips).sort((a, b) => b.v - a.v), onTrip = tl.filter(x => x.d);
  const tripDaysSum = onTrip.reduce((a, x) => a + x.d, 0), tripSpend = onTrip.reduce((a, x) => a + x.v, 0);
  const months = grp(r => r.date.slice(0, 7)).sort((a, b) => a.l.localeCompare(b.l)).map(x => ({...x, l: MON[+x.l.slice(5) - 1] + " " + x.l.slice(0, 4)}));
  const perDay = onTrip.map(x => ({l: x.l, v: Math.round(x.v / x.d), t: `${x.d} days, ${x.n} bills`})).sort((a, b) => b.v - a.v);
  const top = R.slice().sort((a, b) => b.amount_cents - a.amount_cents).slice(0, 8);
  $("#anaBody").innerHTML = fnote + `<div class="bar">${curs.length > 1 ? `<div><label>Currency (amounts in different currencies are never added together)</label><select id="aCur" style="width:auto;min-width:110px">${curs.map(c => `<option ${c === cur ? "selected" : ""}>${c}</option>`).join("")}</select></div>` : ""}
      <div class="hint" style="align-self:center">Uses the From / To and Trip filters from the Bills tab · ${dmy($("#fFrom").value) || "start"} → ${dmy($("#fTo").value) || "today"}</div></div>
    <div class="cards">
      <div class="card"><div class="k">Total spent (${cur})</div><div class="v">${fmt(T, cur)}</div><div class="s">${R.length} bills</div></div>
      <div class="card"><div class="k">Trips</div><div class="v">${onTrip.length}</div><div class="s">${tripDaysSum} days on site</div></div>
      <div class="card"><div class="k">Average per trip</div><div class="v">${onTrip.length ? fmt(Math.round(tripSpend / onTrip.length), cur) : "–"}</div><div class="s">trip bills only</div></div>
      <div class="card"><div class="k">Average per trip day</div><div class="v">${tripDaysSum ? fmt(Math.round(tripSpend / tripDaysSum), cur) : "–"}</div><div class="s">${fmt(tripSpend, cur)} ÷ ${tripDaysSum} days</div></div>
      <div class="card"><div class="k">HQ / local (no trip)</div><div class="v">${fmt(T - tripSpend, cur)}</div><div class="s">${T ? (x => x.toFixed(x < 10 ? 1 : 0))((T - tripSpend) * 100 / T) : 0} % of total</div></div></div>
    <div class="panels">
      <div class="panel"><h3>Spent per trip</h3>${hbars(tl, cur)}<div class="note">Hover a bar for dates and share of total.</div></div>
      <div class="panel"><h3>Cost per day on site, per trip</h3>${perDay.length ? hbars(perDay, cur) : '<div class="hint">No trips in this range.</div>'}<div class="note">Trip total ÷ trip days (leave day and return day both count).</div></div>
      <div class="panel"><h3>By expense column</h3>${hbars(grp(r => r.head), cur)}</div>
      <div class="panel"><h3>By identifier</h3>${hbars(grp(r => r.category || "(none)"), cur)}</div>
      <div class="panel"><h3>By site</h3>${hbars(grp(r => r.trip_site || "HQ / local"), cur)}</div>
      <div class="panel"><h3>By month</h3>${hbars(months, cur)}</div>
      <div class="panel"><h3>By payment</h3>${hbars(grp(r => r.payment || "(not set)"), cur)}</div>
      <div class="panel"><h3>Biggest bills</h3><table class="list" style="border:none"><tbody>${top.map(r => `<tr><td class="rno">${esc(r.receipt_no)}</td><td style="white-space:nowrap">${dmy(r.date)}</td><td>${esc(r.description)}</td><td>${r.trip_code ? `<span class="trip">${esc(r.trip_code)}</span>` : ""}</td><td class="num"><b>${fmt(r.amount_cents, cur)}</b></td></tr>`).join("")}</tbody></table></div>
    </div>`;
  const ac = $("#aCur"); if (ac) ac.onchange = () => { ACUR = ac.value; renderMine(); };
  if ($("#aClr")) $("#aClr").onclick = () => { BF = {}; renderMine(); };
}

// ------------------------------------------------------------ team analysis (uploaded expense files: PDF / Excel)
// Same rules as "Employee Reimbursement - Dashboard.xlsm": Mon-Sun weeks; personal share = own SINGLE bills
// + (all GROUP bills of the team in that week / group size); need/day = weekday ÷ 5, weekend ÷ 2, week ÷ 7.
let TEAM = null, MYALL = null, TUP = [];
const TF = {from: "", to: "", ident: "", person: "", day: "", cur: "", hide: {}};
const PAL = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const isoD = x => x.toISOString().slice(0, 10);
const monW = d => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7); return isoD(x); };
const addD = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return isoD(x); };
const isWE = d => [0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay());
const money0 = (c, cur) => fmt(Math.round(c), cur);

function teamAll() {  // uploaded rows + (optionally) my own Alpex bills
  const st = TEAM.settings, me = S.profile.name;
  let rows = TEAM.rows.filter(r => !(st.use_me && r.employee === me));
  if (st.use_me) rows = rows.concat(MYALL.map(r => ({employee: me, date: r.date, description: r.description, identifier: (r.category || "").toUpperCase(),
    person: (r.person || "").toUpperCase(), head: r.head, amount_cents: r.amount_cents, currency: r.currency, receipt: r.receipt_no, source: "Alpex – my bills"})));
  return rows;
}
function teamCalc(all, rows, st, cur) {
  const emps = [...new Set(all.map(r => r.employee))].sort();
  const act = {};  // a person counts in a week only when they have own bills in it (whole data, filters ignored)
  emps.forEach(e => act[e] = new Set(all.filter(r => r.employee === e).map(r => monW(r.date))));
  if (!rows.length) return {emps, weeks: [], lines: [], act};
  const ds = rows.map(r => r.date).sort(), weeks = [];
  for (let w = monW(ds[0]); w <= monW(ds[ds.length - 1]); w = addD(w, 7)) weeks.push(w);
  const rules = (st.group || []).filter(g => g.from && +g.size > 0).sort((a, b) => a.from.localeCompare(b.from));
  const activeIn = w => emps.filter(e => act[e].has(w));
  const size = w => { const r = rules.filter(g => g.from <= w).pop(); return r ? +r.size : Math.max(activeIn(w).length, 1); };
  const lines = [];
  weeks.forEach(w => {
    const wr = rows.filter(r => monW(r.date) === w), n = size(w);
    const G = {wd: 0, we: 0}; wr.filter(r => r.person === "GROUP").forEach(r => G[isWE(r.date) ? "we" : "wd"] += r.amount_cents);
    activeIn(w).forEach(e => {
      const own = {wd: 0, we: 0}; wr.filter(r => r.employee === e && r.person !== "GROUP").forEach(r => own[isWE(r.date) ? "we" : "wd"] += r.amount_cents);
      const wd = own.wd + G.wd / n, we = own.we + G.we / n;
      lines.push({w, e, wd, we, tot: wd + we, n});
    });
  });
  return {emps, weeks, lines, act};
}
function niceStep(v) { const p = Math.pow(10, Math.floor(Math.log10(v || 1))), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
function lineChart(id, weeks, series, cur, limit) {  // series: {name,color,vals[] (cents or null)}
  const W = 920, H = 300, L = 62, Rm = 150, T = 14, B = 36, pw = W - L - Rm, ph = H - T - B;
  const vals = series.flatMap(s => s.vals.filter(v => v != null)).concat(limit ? [limit] : []);
  const st = niceStep(Math.max(...vals, 1) / 5), maxV = Math.ceil(Math.max(...vals, 1) / st) * st;
  const x = i => L + (weeks.length <= 1 ? pw / 2 : i * pw / (weeks.length - 1)), y = v => T + ph - v / maxV * ph;
  let g = "";
  for (let v = 0; v <= maxV + 1e-9; v += st) g += `<line x1="${L}" x2="${L + pw}" y1="${y(v)}" y2="${y(v)}" stroke="#ececf0"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#666">${esc(fmt(Math.round(v), cur).replace(/\.00$/, ""))}</text>`;
  const k = Math.ceil(weeks.length / 9);
  weeks.forEach((w, i) => { if (i % k === 0) g += `<text x="${x(i)}" y="${H - 12}" text-anchor="middle" font-size="11" fill="#666">${dmy(w).slice(0, 6)}</text>`; });
  if (limit) g += `<line x1="${L}" x2="${L + pw}" y1="${y(limit)}" y2="${y(limit)}" stroke="#666" stroke-dasharray="5 4" stroke-width="1.5"/>`;
  const ends = [];
  series.forEach(s => {
    let d = "", pen = false;
    s.vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1) + " "; pen = true; });
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`;
    s.vals.forEach((v, i) => { if (v != null) g += `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${s.color}" stroke="#fff" stroke-width="2"/>`; });
    const li = s.vals.map((v, i) => v == null ? -1 : i).filter(i => i >= 0).pop();
    if (li != null) ends.push({y: y(s.vals[li]), x: x(li), s});
  });
  if (limit) ends.push({y: y(limit), x: L + pw, s: {name: `limit ${fmt(Math.round(limit), cur)}/day`, color: null}});
  if (series.length <= 4) {  // direct labels at the line ends, pushed apart so they never overlap
    ends.sort((a, b) => a.y - b.y); for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
    ends.forEach(e => g += (e.s.color ? `<circle cx="${L + pw + 12}" cy="${e.y}" r="4" fill="${e.s.color}"/>` : `<line x1="${L + pw + 6}" x2="${L + pw + 18}" y1="${e.y}" y2="${e.y}" stroke="#666" stroke-dasharray="3 2"/>`) +
      `<text x="${L + pw + 22}" y="${e.y + 4}" font-size="11" fill="#191919">${esc(e.s.name.split(" ")[0] === "limit" ? e.s.name : e.s.name.split(" ")[0])}</text>`);
  } else if (limit) g += `<text x="${L + pw + 6}" y="${y(limit) + 4}" font-size="11" fill="#666">limit ${esc(fmt(Math.round(limit), cur))}/day</text>`;
  const hit = weeks.map((w, i) => `<rect data-i="${i}" x="${x(i) - Math.max(pw / Math.max(weeks.length - 1, 1) / 2, 8)}" y="${T}" width="${Math.max(pw / Math.max(weeks.length - 1, 1), 16)}" height="${ph}" fill="transparent"/>`).join("");
  const legend = series.length >= 2 ? `<div class="hint" style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:4px">${series.map(s => `<span><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${s.color};margin-right:5px"></span><span style="color:var(--ink)">${esc(s.name)}</span></span>`).join("")}${limit ? `<span>┄ limit ${esc(fmt(Math.round(limit), cur))}/day</span>` : ""}</div>` : "";
  setTimeout(() => {  // hover: crosshair + tooltip with every person's value for that week
    const box = document.getElementById(id); if (!box) return; const svg = box.querySelector("svg"), tip = box.querySelector(".tip"), cross = svg.querySelector(".cross");
    svg.querySelectorAll("rect[data-i]").forEach(rc => {
      rc.onmouseenter = () => { const i = +rc.dataset.i; cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.style.display = "";
        tip.innerHTML = `<b>Week ${dmy(weeks[i])} – ${dmy(addD(weeks[i], 6))}</b>` + series.filter(s => s.vals[i] != null).sort((a, b) => b.vals[i] - a.vals[i])
          .map(s => `<div><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${s.color};margin-right:5px"></span>${esc(s.name)}: <b>${money0(s.vals[i], cur)}</b></div>`).join("");
        tip.style.display = "block"; const bx = box.getBoundingClientRect(), sx = bx.width / W; tip.style.left = Math.min(x(i) * sx + 12, bx.width - 230) + "px"; tip.style.top = "30px"; };
      rc.onmouseleave = () => { tip.style.display = "none"; cross.style.display = "none"; };
    });
  }, 0);
  return `<div id="${id}" style="position:relative">${legend}<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${g}<line class="cross" y1="${T}" y2="${T + ph}" stroke="#999" style="display:none"/>${hit}</svg>
    <div class="tip" style="display:none;position:absolute;background:#fff;border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:12px;box-shadow:0 4px 16px rgba(0,0,0,.12);pointer-events:none;min-width:200px"></div></div>`;
}
async function renderTeam() {
  if (!TEAM) { $("#anaBody").innerHTML = `<div class="empty">Loading…</div>`; TEAM = await api("/api/team"); MYALL = await api("/api/expenses"); }
  const st = TEAM.settings, all0 = teamAll();
  const curs = [...new Set(all0.map(r => r.currency))].sort((a, b) => (b === "EUR") - (a === "EUR") || a.localeCompare(b));
  if (!curs.includes(TF.cur)) TF.cur = curs[0] || "EUR";
  const cur = TF.cur, all = all0.filter(r => r.currency === cur);
  const rows = all.filter(r => (!TF.from || r.date >= TF.from) && (!TF.to || r.date <= TF.to) && (!TF.ident || r.identifier === TF.ident) &&
    (!TF.person || (TF.person === "GROUP" ? r.person === "GROUP" : r.person !== "GROUP")) && (!TF.day || (TF.day === "we") === isWE(r.date)));
  const C = teamCalc(all, rows, st, cur), limit = Math.round(Number(String(st.limit || "0").replace(",", ".")) * 100) || 0;
  const color = e => PAL[C.emps.indexOf(e) % PAL.length], shown = C.emps.filter(e => !TF.hide[e]);
  const uploaded = {}; TEAM.rows.forEach(r => { const u = uploaded[r.employee] = uploaded[r.employee] || {n: 0, t: {}, src: r.source, at: r.uploaded}; u.n++; u.t[r.currency] = (u.t[r.currency] || 0) + r.amount_cents; });
  const opt = (vals, v) => vals.map(x => `<option value="${esc(x[0])}" ${x[0] === v ? "selected" : ""}>${esc(x[1])}</option>`).join("");
  const idents = [...new Set(all.map(r => r.identifier).filter(Boolean))].sort();
  // per person summary
  const sum = shown.map(e => {
    const L = C.lines.filter(l => l.e === e), share = L.reduce((a, l) => a + l.tot, 0), paid = rows.filter(r => r.employee === e).reduce((a, r) => a + r.amount_cents, 0);
    const days = L.length * 7, wdD = L.length * 5, weD = L.length * 2;
    return {e, share, paid, weeks: L.length, perDay: days ? share / days : 0, wd: wdD ? L.reduce((a, l) => a + l.wd, 0) / wdD : 0, we: weD ? L.reduce((a, l) => a + l.we, 0) / weD : 0,
            above: L.filter(l => limit && l.tot / 7 >= limit).length, grp: rows.filter(r => r.employee === e && r.person === "GROUP").reduce((a, r) => a + r.amount_cents, 0)};
  });
  const totShare = C.lines.reduce((a, l) => a + l.tot, 0), totPaid = rows.reduce((a, r) => a + r.amount_cents, 0);
  const ser = shown.map(e => ({name: e, color: color(e), vals: C.weeks.map(w => { const l = C.lines.find(l => l.w === w && l.e === e); return l ? l.tot / 7 : null; })}));
  const cum = shown.map(e => { let s = 0; return {name: e, color: color(e), vals: C.weeks.map(w => { const l = C.lines.find(l => l.w === w && l.e === e); if (!l) return null; s += l.tot; return s; })}; });
  const adv = st.adv || {};
  const settle = C.emps.map(e => { const a = adv[e] || {}, ta = ["initial", "top1", "top2"].reduce((s, k) => s + Math.round(Number(String(a[k] || 0).replace(",", ".")) * 100), 0);
    const paid = all.filter(r => r.employee === e).reduce((s, r) => s + r.amount_cents, 0); return {e, a, ta, paid, bal: ta - paid}; });
  $("#anaBody").innerHTML = `
    <div class="panel" style="margin-bottom:14px"><h3>Upload expense files</h3>
      <div class="drop" id="tDrop">Drop PDF / Excel expense reports here, or click to choose (several at once). Alpex exports are read 100 % exactly; other sheets are only accepted when every bill adds up to the sheet's TOTAL.
        <input type="file" id="tFile" multiple accept=".pdf,.xlsx,.xlsm,application/pdf" style="display:none"></div>
      <div id="tMsg" style="margin-top:8px">${TUP.map(m => `<div class="${m.ok ? "" : "miss"}" style="font-size:13px">${m.ok ? "✔" : "✖"} ${esc(m.t)}</div>`).join("")}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${C.emps.map(e => { const u = uploaded[e], mine = st.use_me && e === S.profile.name;
        return `<label class="tag" style="font-size:12px;padding:5px 9px;display:flex;align-items:center;gap:6px;cursor:pointer;color:var(--ink)"><input type="checkbox" data-show="${esc(e)}" ${TF.hide[e] ? "" : "checked"} style="width:auto">
          <span style="width:9px;height:9px;border-radius:50%;background:${color(e)}"></span><b>${esc(e)}</b> · ${all0.filter(r => r.employee === e).length} bills · ${esc(mine ? "my Alpex bills" : (u ? u.src : ""))}
          ${!mine && u ? `<a href="#" data-del="${esc(e)}" title="Remove this person's uploaded data" style="color:var(--bad);text-decoration:none">✕</a>` : ""}</label>`; }).join("") || '<span class="hint">No data yet – upload the files of each person.</span>'}</div>
      ${TEAM.rows.length ? `<div style="margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="sm dang" id="tDelAll">🗑 Delete all uploaded data</button>
        <span class="hint">${TEAM.rows.length} uploaded rows from ${Object.keys(uploaded).length} people. Your own bills in Alpex are never deleted by this. ✕ on a name removes one person.</span></div>` : ""}</div>
    <div class="bar">
      <div><label>From</label><input type="date" id="tFrom" value="${TF.from}"></div><div><label>To</label><input type="date" id="tTo" value="${TF.to}"></div>
      <div><label>Identifier</label><select id="tIdent">${opt([["", "All"]].concat(idents.map(i => [i, i])), TF.ident)}</select></div>
      <div><label>Person</label><select id="tPerson">${opt([["", "All"], ["SINGLE", "SINGLE (own)"], ["GROUP", "GROUP (shared)"]], TF.person)}</select></div>
      <div><label>Days</label><select id="tDay">${opt([["", "All days"], ["wd", "Weekdays"], ["we", "Weekends"]], TF.day)}</select></div>
      ${curs.length > 1 ? `<div><label>Currency</label><select id="tCur">${opt(curs.map(c => [c, c]), cur)}</select></div>` : ""}
      <div><label>Daily limit (${esc(cur)}/day)</label><input id="tLimit" value="${esc(st.limit || "")}" style="width:110px"></div>
      <div><label>&nbsp;</label><label style="color:var(--ink);font-size:13px"><input type="checkbox" id="tMe" ${st.use_me ? "checked" : ""} style="width:auto"> Include my Alpex bills</label></div>
      <div><label>&nbsp;</label><button class="sm" id="tClr">✕ Clear filters</button></div></div>
    <div class="panel" style="margin-bottom:14px"><h3>Group bills – how many people share them</h3>
      <div class="hint">Empty = automatic: the number of people who have bills that week. Add periods to fix it (e.g. 3 from 20-Jul, 4 from 17-Aug as in the team workbook).</div>
      <div id="tRules">${(st.group || []).map((g, i) => `<div class="rate">from <input type="date" data-gf="${i}" value="${esc(g.from)}" style="width:160px"> shared by <input data-gs="${i}" value="${esc(g.size)}" style="width:60px"> people <button class="sm dang" data-gd="${i}">✕</button></div>`).join("")}</div>
      <button class="sm" id="tAddRule" style="margin-top:6px">＋ Add period</button></div>
    ${!rows.length ? `<div class="empty">No bills for these filters.</div>` : `
    <div class="cards">
      <div class="card"><div class="k">Bills (filtered)</div><div class="v">${rows.length}</div><div class="s">${dmy(rows[0].date)} → ${dmy(rows[rows.length - 1].date)} · ${C.weeks.length} weeks</div></div>
      <div class="card"><div class="k">Paid from cards</div><div class="v">${money0(totPaid, cur)}</div><div class="s">all people, these filters</div></div>
      <div class="card"><div class="k">Sum of personal shares</div><div class="v">${money0(totShare, cur)}</div><div class="s">${Math.abs(totShare - totPaid) < 1 ? "✔ equals paid – every group bill fully shared" : `differs by ${money0(totShare - totPaid, cur)} (group size ≠ people active)`}</div></div>
      ${limit ? `<div class="card"><div class="k">Weeks above the limit</div><div class="v">${C.lines.filter(l => !TF.hide[l.e] && l.tot / 7 >= limit).length}</div><div class="s">of ${C.lines.filter(l => !TF.hide[l.e]).length} person-weeks · limit ${money0(limit, cur)}/day</div></div>` : ""}</div>
    <div class="panel" style="margin-bottom:14px"><h3>Cost per day, week by week (personal share ÷ 7)</h3>${lineChart("tcA", C.weeks, ser, cur, limit)}<div class="note">Hover a week for every person's value. The weekly table below is the same data.</div></div>
    <div class="panel" style="margin-bottom:14px"><h3>Cumulative personal share</h3>${lineChart("tcB", C.weeks, cum, cur, 0)}</div>
    <div style="margin-bottom:14px">
      <div class="panel"><h3>Per person</h3><table class="list" style="border:none"><thead><tr><th>Person</th><th class="num">Paid</th><th class="num">Personal share</th><th class="num">Paid for others</th><th class="num">€/day</th><th class="num">Weekday/day</th><th class="num">Weekend/day</th><th class="num">Weeks ▲</th></tr></thead><tbody>
        ${sum.map(s => `<tr><td><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${color(s.e)};margin-right:6px"></span>${esc(s.e)}</td><td class="num">${money0(s.paid, cur)}</td><td class="num"><b>${money0(s.share, cur)}</b></td>
          <td class="num">${money0(s.paid - s.share, cur)}</td><td class="num">${money0(s.perDay, cur)}</td><td class="num">${money0(s.wd, cur)}</td><td class="num">${money0(s.we, cur)}</td><td class="num">${s.above} / ${s.weeks}</td></tr>`).join("")}</tbody></table>
        <div class="note">Paid for others = paid from own card − own share (group bills paid for colleagues).</div></div></div>
    <div class="panel" style="margin-bottom:14px"><h3>Weekly reimbursement table</h3><div style="max-height:520px;overflow:auto"><table class="list" style="border:none"><thead><tr><th>Week (Mon–Sun)</th><th>Person</th><th class="num">Weekday share</th><th class="num">Weekday need/day</th><th class="num">Weekend share</th><th class="num">Weekend need/day</th><th class="num">Week total</th><th class="num">Overall/day</th><th>Status</th></tr></thead><tbody>
      ${C.lines.filter(l => !TF.hide[l.e]).map(l => { const ab = limit && l.tot / 7 >= limit; return `<tr><td style="white-space:nowrap">${dmy(l.w)} – ${dmy(addD(l.w, 6))}</td><td>${esc(l.e)}</td><td class="num">${money0(l.wd, cur)}</td><td class="num">${money0(l.wd / 5, cur)}</td>
        <td class="num">${money0(l.we, cur)}</td><td class="num">${money0(l.we / 2, cur)}</td><td class="num"><b>${money0(l.tot, cur)}</b></td><td class="num">${money0(l.tot / 7, cur)}</td>
        <td style="white-space:nowrap">${limit ? (ab ? '<span style="color:#f18a59">▲</span> Above limit' : '<span style="color:#0aac23">✓</span> Below limit') : ""}</td></tr>`; }).join("")}</tbody></table></div>
      <div class="note">Group bills are split by ${(st.group || []).length ? "the periods set above" : "the number of people with bills that week"}, the same rule as the team dashboard workbook. A person appears only in weeks where they have own bills.</div></div>`}
    <div class="panel"><h3>Company advance, top-ups &amp; forex card balance</h3><table class="list" style="border:none"><thead><tr><th>Person</th><th>Initial advance</th><th>Top-up 1</th><th>Top-up 2</th><th class="num">Total advance</th><th class="num">Paid from card</th><th class="num">Card balance</th></tr></thead><tbody>
      ${settle.map(s => `<tr><td>${esc(s.e)}</td>${["initial", "top1", "top2"].map(k => `<td><input data-adv="${esc(s.e)}" data-k="${k}" value="${esc(s.a[k] || "")}" inputmode="decimal" style="width:100px"></td>`).join("")}
        <td class="num">${money0(s.ta, cur)}</td><td class="num">${money0(s.paid, cur)}</td><td class="num"><b style="color:${s.bal < 0 ? "var(--bad)" : "var(--ok)"}">${money0(s.bal, cur)}</b></td></tr>`).join("")}</tbody></table>
      <div class="note">Paid from card = every bill of the person in ${esc(cur)} (filters ignored). Balance = total advance − paid.</div></div>`;
  // events
  const save = async patch => { TEAM = await api("/api/team/settings", {method: "POST", body: patch}); renderTeam(); };
  const drop = $("#tDrop"), inp = $("#tFile");
  drop.onclick = e => { if (e.target === drop) inp.click(); };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add("hot"); }; drop.ondragleave = () => drop.classList.remove("hot");
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove("hot"); teamUpload(e.dataTransfer.files); };
  inp.onchange = () => { teamUpload(inp.files); inp.value = ""; };
  $("#anaBody").querySelectorAll("[data-del]").forEach(a => a.onclick = async e => { e.preventDefault(); e.stopPropagation();
    if (!confirm(`Remove the uploaded data of ${a.dataset.del}? (Upload the file again to bring it back.)`)) return;
    TEAM = await api("/api/team/employee", {method: "DELETE", body: {employee: a.dataset.del}}); renderTeam(); });
  if ($("#tDelAll")) $("#tDelAll").onclick = async () => {
    if (!confirm(`Delete ALL uploaded data (${TEAM.rows.length} rows from ${Object.keys(uploaded).join(", ")})?\n\nYour own Alpex bills stay. This cannot be undone – upload the files again if you need them.`)) return;
    TEAM = await api("/api/team/all", {method: "DELETE"}); TUP = []; TF.hide = {}; toast("Uploaded data deleted – only your own bills remain"); renderTeam(); };
  $("#anaBody").querySelectorAll("[data-show]").forEach(c => c.onchange = () => { TF.hide[c.dataset.show] = !c.checked; renderTeam(); });
  [["#tFrom", "from"], ["#tTo", "to"], ["#tIdent", "ident"], ["#tPerson", "person"], ["#tDay", "day"], ["#tCur", "cur"]].forEach(([s, k]) => { const el = $(s); if (el) el.onchange = () => { TF[k] = el.value; renderTeam(); }; });
  $("#tClr").onclick = () => { Object.assign(TF, {from: "", to: "", ident: "", person: "", day: "", hide: {}}); renderTeam(); };
  $("#tLimit").onchange = () => { const v = $("#tLimit").value.replace(",", ".").trim(); if (v && !(Number(v) >= 0)) return toast("Limit must be a number", 1); save({limit: v}); };
  $("#tMe").onchange = () => save({use_me: $("#tMe").checked});
  const rules = () => (st.group || []).map(g => ({...g}));
  $("#tAddRule").onclick = () => save({group: rules().concat([{from: TF.from || (rows[0] || {}).date || today(), size: 3}])});
  $("#anaBody").querySelectorAll("[data-gd]").forEach(b => b.onclick = () => { const r = rules(); r.splice(+b.dataset.gd, 1); save({group: r}); });
  $("#anaBody").querySelectorAll("[data-gf],[data-gs]").forEach(el => el.onchange = () => { const r = rules(), i = +(el.dataset.gf ?? el.dataset.gs);
    if (el.dataset.gs !== undefined && !(Number(el.value) >= 1)) return toast("Group size must be 1 or more", 1);
    r[i][el.dataset.gf !== undefined ? "from" : "size"] = el.dataset.gf !== undefined ? el.value : +el.value; save({group: r}); });
  $("#anaBody").querySelectorAll("[data-adv]").forEach(el => el.onchange = () => { const v = el.value.replace(",", ".").trim(); if (v && !(Number(v) >= 0)) return toast("Advance must be a number", 1);
    const a = JSON.parse(JSON.stringify(st.adv || {})); a[el.dataset.adv] = a[el.dataset.adv] || {}; a[el.dataset.adv][el.dataset.k] = v; save({adv: a}); });
}
async function teamUpload(files) {
  TUP = [];
  for (const f of [...files]) {
    $("#tMsg").innerHTML = `<div class="hint">Reading ${esc(f.name)}…</div>`;
    const data = await new Promise(res => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(f); });
    try {
      const r = await api("/api/team/upload", {method: "POST", body: {name: f.name, data}});
      r.employees.forEach(e => TUP.push({ok: true, t: `${f.name}: ${e.employee} – ${e.bills} bills, ${Object.entries(e.totals).map(([c, v]) => fmt(v, c)).join(" + ")} (${dmy(e.from)} → ${dmy(e.to)})${e.exact ? " · exact Alpex data" : " · checked against sheet TOTAL"}${e.replaced ? ` · replaced ${e.replaced} older rows` : ""}`}));
    } catch (e) { TUP.push({ok: false, t: e.message}); }
  }
  TEAM = await api("/api/team"); renderTeam();
}

// ------------------------------------------------------------ settings
let getSet = null;
function renderCustom() {
  const names = {description: "Descriptions", category: "Identifiers", person: "Person", payment: "Payment", site: "Sites"};
  $("#customLists").innerHTML = Object.keys(names).map(k => {
    const c = (S.lists[k] || []).filter(x => x.custom);
    return `<div style="margin:4px 0"><b style="color:var(--ink)">${names[k]}:</b> ${c.length ? c.map(x => `<span class="tag">${esc(x.v)} <a href="#" data-k="${k}" data-v="${esc(x.v)}" style="color:var(--bad);text-decoration:none">×</a></span>`).join(" ") : "none"}</div>`;
  }).join("");
  $("#customLists").querySelectorAll("a").forEach(a => a.onclick = async e => {
    e.preventDefault(); S = await api("/api/lists", {method: "DELETE", body: {kind: a.dataset.k, value: a.dataset.v}}); renderCustom();
  });
}
$("#bSettings").onclick = async () => {
  S = await api("/api/state");   // fresh "next number" (bills may have been saved from another window)
  showErr("#setErr"); const p = {...S.profile};
  p.id_next = S.next_seq || p.id_next;
  getSet = profileForm($("#setForm"), p, false); renderCustom(); renderSync($("#syncBox"), false); $("#mSet").classList.add("on");
};
$("#bSetSave").onclick = async () => {
  showErr("#setErr");
  try { const o = getSet(); if (o.signature === "") throw new Error("Signature cannot be empty – sign again"); S = await api("/api/profile", {method: "POST", body: o});
        $("#mSet").classList.remove("on"); toast("Settings saved"); startMain(); }
  catch (e) { showErr("#setErr", e); }
};
$("#bSetCancel").onclick = () => $("#mSet").classList.remove("on");
document.addEventListener("keydown", e => { if (e.key === "Escape") ["#mExport", "#mSet", "#mTrip"].forEach(m => $(m).classList.remove("on")); });

boot().catch(e => toast(e.message, 1));
