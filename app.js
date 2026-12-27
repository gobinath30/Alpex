"use strict";
// Alpex mobile – runs completely on the phone (IndexedDB). Same rules as the PC app: GS-001 numbers, amounts in cents, per-currency totals.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const nowIso = () => new Date().toISOString().slice(0, 19);
const dmy = iso => dmyP(iso);
const decOf = cur => (CURR[cur] || [0, 2])[1];
const fmt = (c, cur) => (CURR[cur] || [cur])[0] + " " + numFmt(c, cur);
function toast(m, bad) { const t = $("#toast"); t.textContent = m; t.className = bad ? "bad" : ""; t.style.display = "block"; clearTimeout(t._h); t._h = setTimeout(() => t.style.display = "none", bad ? 5000 : 2600); }
const showErr = (el, e) => { el.textContent = e ? (e.message || e) : ""; el.style.display = e ? "block" : "none"; };

// ---------------------------------------------------------------- storage (IndexedDB on the phone)
let DBH;
function openDB() {
  return new Promise((ok, bad) => {
    const r = indexedDB.open("alpex", 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("kv"); d.createObjectStore("bills", {keyPath: "id", autoIncrement: true});
      d.createObjectStore("trips", {keyPath: "id", autoIncrement: true}); d.createObjectStore("photos", {keyPath: "id", autoIncrement: true}); };
    r.onsuccess = () => { DBH = r.result; ok(); }; r.onerror = () => bad(r.error);
  });
}
const tx = (store, mode, fn) => new Promise((ok, bad) => { const t = DBH.transaction(store, mode), s = t.objectStore(store); let res; const q = fn(s); if (q) q.onsuccess = () => res = q.result; t.oncomplete = () => ok(res); t.onerror = t.onabort = () => bad(t.error); });
const getAll = st => tx(st, "readonly", s => s.getAll());
const put = (st, v, k) => tx(st, "readwrite", s => k === undefined ? s.put(v) : s.put(v, k));
const getK = (st, k) => tx(st, "readonly", s => s.get(k));
const del = (st, k) => tx(st, "readwrite", s => s.delete(k));
const kvGet = async (k, d) => (await getK("kv", k)) ?? d;
const kvSet = (k, v) => put("kv", v, k);

let P = null, BILLS = [], TRIPS = [], LISTS = {}, LEARN = null, VIEW = "bills", FILT = {month: "", q: "", trip: "", del: false, col: {}, from: "", to: "", open: false};
async function loadAll() {
  P = await kvGet("profile", null); BILLS = await getAll("bills"); TRIPS = await getAll("trips");
  LISTS = await kvGet("lists", {}); LEARN = await kvGet("learn", {desc_cat: {...DESC_CAT}, cat_head: {...CAT_HEAD}});
  BILLS.sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq); TRIPS.sort((a, b) => a.start.localeCompare(b.start));
  for (const x of BILLS) if (!x.uid) { x.uid = newUid(); await put("bills", x); }   // permanent id: lets the PC recognise a bill on every later import
  for (const x of TRIPS) if (!x.uid) { x.uid = newUid(); await put("trips", x); }
}
function newUid() { const a = new Uint8Array(16); crypto.getRandomValues(a); return [...a].map(v => v.toString(16).padStart(2, "0")).join(""); }
// exact money conversion: integer cents × decimal rate string, rounded half-up – same result as the PC (Python Decimal ROUND_HALF_UP)
function convCents(cents, rate) {
  const s = String(rate).trim().replace(",", "."); if (!/^\d*\.?\d+$/.test(s)) throw new Error("Bad exchange rate " + rate);
  const [i, f = ""] = s.split("."), k = BigInt(10) ** BigInt(f.length), r = BigInt((i || "0") + f), x = BigInt(cents) * r;
  return Number((x * 2n + k) / (2n * k));
}
const listOf = k => [...new Set([...(LISTS[k] || []), ...(k === "site" ? [] : LIST_DEF(k))])];
const LIST_DEF = k => DEFAULT_LISTS[k] || [];
const rno = seq => `${P.id_prefix}${P.id_sep}${String(seq).padStart(P.id_digits, "0")}`;
const nextSeq = () => {   // no spread: works for any number of bills. A typed 'gs-150' blocks GS-150 too
  let n = BILLS.reduce((m, b) => Math.max(m, b.seq + 1), +P.id_next || 1); const used = new Set(BILLS.map(b => String(b.receipt_no).toUpperCase()));
  while (used.has(rno(n).toUpperCase())) n++; return n; };
// Settings → Bill number: "auto" = always the next number; "manual" = the bill's own number may be typed (empty = automatic). Never twice.
const rnoMode = () => P.rno_mode === "manual" ? "manual" : "auto";
const cleanRno = v => String(v || "").replace(/\s+/g, " ").trim().slice(0, 40);
// same photo added twice: fingerprint of the original file (o) and of the stored JPEG (j)
const sha = async buf => [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map(v => v.toString(16).padStart(2, "0")).join("");
let PHASH = null;   // photo id -> {o, j}; built once, saved in the photo records
async function photoHashes() {
  if (PHASH) return PHASH; const h = {};
  for (const b of BILLS) for (const id of b.photos || []) { if (h[id]) continue; const p = await getK("photos", id); if (!p) continue;
    if (!p.jhash) { p.jhash = await sha(await p.blob.arrayBuffer()); await put("photos", p); } h[id] = {o: p.ohash, j: p.jhash}; }
  return PHASH = h;
}
async function sameFile(p, skipId) {   // saved bills that already have this photo
  const h = await photoHashes(), ids = new Set(Object.keys(h).filter(id => (p.ohash && h[id].o === p.ohash) || h[id].j === p.jhash).map(Number));
  return BILLS.filter(b => b.id !== skipId && (b.photos || []).some(id => ids.has(id)));
}
// amount as typed -> exact cents. Accepts 10000 · 10,000 · 1,00,000 · 10000.50 · 10,000.50 · 10000,50 · 10.000,50 · spaces. null = not a valid amount
function parseAmt(v) {
  let s = String(v).replace(/[\s'’]/g, ""); if (!s) return null;
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");   // both: the last one is the decimal mark
  else if (lc >= 0) s = /^\d{1,3}(,\d{2,3})*,\d{3}$/.test(s) ? s.replace(/,/g, "") : (s.split(",").length === 2 ? s.replace(",", ".") : s);   // 10,000 / 1,00,000 = thousands; 10,5 = decimal
  else if (s.split(".").length > 2 && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");   // 1.000.000 = thousands
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s); if (!m) return null;
  const ip = m[1].replace(/^0+(?=\d)/, ""), fp = m[2] || "", cents = Number(ip) * 100 + Number((fp + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  return {cents, fp};   // caller rejects fp longer than the currency's decimals
}
// open trip = end "" (end date not known yet): covers every day from its start, also across months, until an end date is set (same as PC)
const tEnd = t => t.end || "9999-12-31";
const tEndTxt = t => t.end ? dmy(t.end) : "open";
const tripOn = d => TRIPS.find(t => t.start <= d && tEnd(t) >= d);
const tripById = id => TRIPS.find(t => t.id === id);
const tripName = t => `${t.code} · ${t.site} (${dmy(t.start)} – ${tEndTxt(t)})`;
// From / To / "still on the trip" – one block for the Trips page (p="t") and the new-trip box in a bill (p="nt")
const tripDatesHtml = (p, s, e) => `<div class="row"><div><label>From *</label><input type="date" id="${p}Start" value="${s}"></div><div><label>To</label><input type="date" id="${p}End" value="${e || ""}" ${e ? "" : "disabled"}></div></div>
  <label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="${p}Open" ${e ? "" : "checked"}> Still on the trip – end date not known yet</label>`;
function bindTripDates(p) {
  const S_ = $(`#${p}Start`), E = $(`#${p}End`), O = $(`#${p}Open`);
  O.onchange = () => { E.disabled = O.checked; if (O.checked) E.value = ""; else if (!E.value) E.value = today() > S_.value ? today() : S_.value; };
  S_.onchange = () => { if (E.value && E.value < S_.value) E.value = S_.value; };
  return () => { if (!O.checked && !E.value) throw new Error("Enter the end date, or tick “Still on the trip”"); return O.checked ? "" : E.value; };
}
const totals = rows => { const o = {}; rows.forEach(r => o[r.currency] = (o[r.currency] || 0) + r.amount_cents); return o; };
const curOrder = o => Object.keys(o).sort((a, b) => (a !== P.home_currency) - (b !== P.home_currency) || a.localeCompare(b));

// ---------------------------------------------------------------- photos: any picture (also iPhone HEIC) -> JPEG max 1600 px
async function toJpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error(`${file.name}: picture cannot be read`)); i.src = url; });
    const sc = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.82));
    return {blob, w, h};
  } finally { URL.revokeObjectURL(url); }
}
const photoURL = {}; async function thumb(id) { if (photoURL[id]) return photoURL[id]; const p = await getK("photos", id); return p ? (photoURL[id] = picURL(p)) : ""; }
// a bill PDF (receipt as PDF file, e.g. Uber) is shown as a "PDF" card with its file name
const pdfIcon = name => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="150"><rect x="2" y="2" width="116" height="146" rx="8" fill="#fff" stroke="#c62828" stroke-width="4"/><text x="60" y="72" font-size="34" font-family="Arial" font-weight="bold" fill="#c62828" text-anchor="middle">PDF</text><text x="60" y="108" font-size="11" font-family="Arial" fill="#333" text-anchor="middle">${esc(String(name || "").slice(0, 20))}</text></svg>`);
const picURL = p => p.kind === "pdf" ? pdfIcon(p.name) : URL.createObjectURL(p.blob);

// ---------------------------------------------------------------- sheet (full-screen form)
function sheet(title, html, act) {
  $("#shTitle").textContent = title; $("#shBody").innerHTML = html; $("#shAct").innerHTML = act || ""; $("#sheet").classList.add("on"); $("#sheet").scrollTop = 0;
}
const closeSheet = () => $("#sheet").classList.remove("on");
$("#shBack").onclick = () => { if ($("#sheet")._dirty && !confirm("Discard changes?")) return; $("#sheet")._dirty = false; closeSheet(); };

// ---------------------------------------------------------------- signature pad
function sigPad(canvas, existing) {
  const g = canvas.getContext("2d"), r = canvas.getBoundingClientRect(), k = window.devicePixelRatio || 1;
  canvas.width = r.width * k; canvas.height = r.height * k; g.scale(k, k); g.lineWidth = 2.2; g.lineCap = g.lineJoin = "round"; g.strokeStyle = "#0a2a6b";
  let drawn = false, last = null;
  if (existing) { const i = new Image(); i.onload = () => { const s = Math.min(r.width / i.width, r.height / i.height); g.drawImage(i, (r.width - i.width * s) / 2, (r.height - i.height * s) / 2, i.width * s, i.height * s); }; i.src = existing; }
  const pt = e => { const b = canvas.getBoundingClientRect(), t = e.touches ? e.touches[0] : e; return [t.clientX - b.left, t.clientY - b.top]; };
  const down = e => { e.preventDefault(); last = pt(e); }, move = e => { if (!last) return; e.preventDefault(); const p = pt(e); g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke(); last = p; drawn = true; }, up = () => last = null;
  canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  const show = src => { const i = new Image(); i.onload = () => { g.clearRect(0, 0, r.width, r.height); const s = Math.min(r.width / i.width, r.height / i.height); g.drawImage(i, (r.width - i.width * s) / 2, (r.height - i.height * s) / 2, i.width * s, i.height * s); }; i.src = src; };
  return {clear() { g.clearRect(0, 0, r.width, r.height); drawn = false; existing = null; }, get() { return drawn ? canvas.toDataURL("image/png") : (existing || ""); },
          set(url) { existing = url; drawn = false; show(url); }};
}
// photo / picture of a signature -> clean PNG: paper turned transparent, trimmed to the ink (looks like a real signature on the PDF)
async function sigFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("This picture cannot be opened – use a JPG/PNG or a photo")); i.src = url; });
    const sc = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * sc)), h = Math.max(1, Math.round(img.naturalHeight * sc));
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h), px = d.data; let lum = 0;
    for (let i = 0; i < px.length; i += 4) lum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    const cut = Math.min(200, lum / (px.length / 4) - 45);   // paper brightness − margin (works for photos of paper, not only scans)
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      if (l >= cut) px[i + 3] = 0; else { px[i + 3] = Math.min(255, Math.round((cut - l) * 4)); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0 || (x1 - x0) * (y1 - y0) < 200) throw new Error("No signature found in this picture – sign with a dark pen on white paper and take the photo close up");
    g.putImageData(d, 0, 0);
    const pad = 6, cx = Math.max(0, x0 - pad), cy = Math.max(0, y0 - pad), cw = Math.min(w, x1 + pad) - cx, ch = Math.min(h, y1 + pad) - cy;
    const o = document.createElement("canvas"); o.width = cw; o.height = ch; o.getContext("2d").drawImage(c, cx, cy, cw, ch, 0, 0, cw, ch);
    return o.toDataURL("image/png");
  } finally { URL.revokeObjectURL(url); }
}

// ---------------------------------------------------------------- profile (registration + settings)
function profileHTML(p) {
  const countries = Object.keys(COUNTRIES).sort();
  return `<div class="row"><div style="flex:0 0 90px"><label>Title</label><select id="pTitle">${["Mr.", "Ms.", "Mrs.", "Dr.", ""].map(t => `<option value="${t}" ${t === (p.title ?? "Mr.") ? "selected" : ""}>${t || "–"}</option>`).join("")}</select></div>
    <div><label>Full name *</label><input id="pName" value="${esc(p.name)}" autocomplete="name"></div></div>
    <label>Position *</label><input id="pPos" value="${esc(p.position)}">
    <label>E-mail *</label><input id="pMail" type="email" value="${esc(p.email)}" autocomplete="email">
    <label>Supervisor (signs the report)</label><input id="pSup" value="${esc(p.supervisor ?? "")}" placeholder="e.g. Mr. Firstname Lastname">
    <label>Company</label><input id="pComp" value="${esc(p.company ?? "Alpitronic India Private Limited")}">
    <label>Company address</label><input id="pAddr" value="${esc(p.company_address ?? "B wing Sr. No. 210/3, Lunkad Sky Cruise, Konark Nagar, Pune, 411014")}">
    <label>Home country (report currency)</label><select id="pCountry">${countries.map(c => `<option ${c === (p.home_country || "India") ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
    <label>Bill number format</label><div class="row"><input id="pPre" maxlength="8" placeholder="GS" value="${esc(p.id_prefix)}"><select id="pSep">${["-", "/", "_", ""].map(s => `<option value="${s}" ${s === (p.id_sep ?? "-") ? "selected" : ""}>${s || "none"}</option>`).join("")}</select>
      <select id="pDig">${[1, 2, 3, 4, 5, 6].map(n => `<option ${n == (p.id_digits || 3) ? "selected" : ""}>${n}</option>`).join("")}</select><input id="pNext" type="number" inputmode="numeric" min="1" value="${esc(p.id_next || 1)}"></div>
    <div class="hint">prefix · separator · digits · ${P ? "next number" : "start number"} → <b id="pPrev"></b></div>
    <label>Bill number</label><select id="pRno"><option value="auto">Automatic only</option><option value="manual">Manual + automatic (type the bill's own number; empty = automatic)</option></select>
    <label>Signature *</label><div class="hint">Sign with your finger, or upload a photo / picture of your signature.</div><canvas class="sig" id="pSig"></canvas>
    <div class="row" style="margin-top:6px"><button class="b sm" id="pSigUp">📷 Upload signature picture</button><button class="b sm" id="pSigClr">Clear signature</button></div>
    <input type="file" id="pSigF" accept="image/*" style="display:none"><div class="err" id="pSigErr"></div>
    <div class="err" id="pErr"></div>`;
}
function bindProfile(p) {
  const prev = () => { const n = +$("#pNext").value || 1, pre = ($("#pPre").value || "XX").toUpperCase(), s = $("#pSep").value, d = +$("#pDig").value; $("#pPrev").textContent = `${pre}${s}${String(n).padStart(d, "0")}, ${pre}${s}${String(n + 1).padStart(d, "0")} …`; };
  let auto = !p.id_prefix;
  $("#pName").oninput = () => { if (auto) $("#pPre").value = $("#pName").value.trim().split(/\s+/).filter(Boolean).map(w => w[0]).join("").slice(0, 3).toUpperCase(); prev(); };
  $("#pRno").value = p.rno_mode === "manual" ? "manual" : "auto";
  $("#pPre").oninput = () => { auto = false; prev(); }; ["#pSep", "#pDig", "#pNext"].forEach(s => $(s).oninput = prev); prev();
  const sig = sigPad($("#pSig"), p.signature); $("#pSigClr").onclick = () => { sig.clear(); showErr($("#pSigErr")); };
  $("#pSigUp").onclick = () => $("#pSigF").click();
  $("#pSigF").onchange = async e => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; showErr($("#pSigErr"));
    try { sig.set(await sigFromFile(f)); } catch (er) { showErr($("#pSigErr"), er); } };
  return () => {
    const o = {title: $("#pTitle").value, name: $("#pName").value.trim(), position: $("#pPos").value.trim(), email: $("#pMail").value.trim(), supervisor: $("#pSup").value.trim(),
      company: $("#pComp").value.trim(), company_address: $("#pAddr").value.trim(), home_country: $("#pCountry").value, id_prefix: $("#pPre").value.trim().toUpperCase(),
      id_sep: $("#pSep").value, id_digits: +$("#pDig").value, id_next: +$("#pNext").value || 1, rno_mode: $("#pRno").value, signature: sig.get(), purpose: p.purpose || ""};
    o.home_currency = COUNTRIES[o.home_country] || "INR";
    if (!o.name || !o.position || !o.email) throw new Error("Name, position and e-mail are needed");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.email)) throw new Error("E-mail is not valid");
    if (!/^[A-Z0-9]{1,8}$/.test(o.id_prefix)) throw new Error("Prefix: 1–8 letters/numbers, e.g. GS");
    const used = Math.max(0, ...BILLS.map(b => b.seq)); if (o.id_next <= used) throw new Error(`Next number must be higher than ${used} (already used)`);
    if (!o.signature) throw new Error("Please sign in the signature box");
    return o;
  };
}
function register() {
  $("#main").innerHTML = `<div class="card"><h2 style="margin:4px 0">Welcome to Alpex</h2><div class="hint">Register once – these details go on every expense report. Everything stays on this phone.</div>
    ${profileHTML({})}<button class="b p" id="pSave" style="width:100%;margin-top:14px">Register</button></div>`;
  const get = bindProfile({});
  $("#pSave").onclick = async () => { try { const o = get(); await kvSet("profile", o); P = o; toast("Registered – add your first bill"); start(); } catch (e) { showErr($("#pErr"), e); } };
}

// ---------------------------------------------------------------- views
function start() {
  $("#nav").style.display = ""; $("#fab").style.display = ""; $("#who").innerHTML = `${esc(P.name)}<br>${esc(P.position)}`;
  render();
}
document.querySelectorAll("#nav button").forEach(b => b.onclick = () => { VIEW = b.dataset.v; document.querySelectorAll("#nav button").forEach(x => x.classList.toggle("on", x === b)); render(); window.scrollTo(0, 0); });
$("#fab").onclick = () => openBill(null); $("#fabMany").onclick = () => openMany();
function render() {
  $("#fab").style.display = VIEW === "bills" || VIEW === "trips" ? "" : "none"; $("#fabMany").style.display = VIEW === "bills" ? "" : "none";
  ({bills: renderBills, trips: renderTrips, ana: renderAna, export: renderExport, set: renderSet})[VIEW]();
}
const months = () => [...new Set(BILLS.filter(b => !b.deleted).map(b => b.date.slice(0, 7)))].sort().reverse();
const mName = ym => { const [y, m] = ym.split("-"); return `${MONS[+m - 1]} ${y}`; };
// column filters (same set as the PC Bills table) + date range; shared by Bills and Analysis
const FCOLS = [["head", "Expense column"], ["category", "Identifier"], ["person", "Person"], ["country", "Country"], ["currency", "Currency"], ["payment", "Payment"], ["photo", "Photo"]];
const fval = (b, k) => k === "photo" ? (b.photos.length ? "With photo" : "Without photo") : (b[k] || "(empty)");
const nFilt = () => FCOLS.filter(([k]) => FILT.col[k]).length + (FILT.from ? 1 : 0) + (FILT.to ? 1 : 0);
function billMatch(b) {
  return (!FILT.from || b.date >= FILT.from) && (!FILT.to || b.date <= FILT.to) && FCOLS.every(([k]) => !FILT.col[k] || fval(b, k) === FILT.col[k]);
}
function isoD(x) { x = new Date(x); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); }
function presetRange(r) {   // This month / Last month / This year / All
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  if (r === "m") return [isoD(new Date(y, m, 1)), isoD(new Date(y, m + 1, 0))];
  if (r === "l") return [isoD(new Date(y, m - 1, 1)), isoD(new Date(y, m, 0))];
  if (r === "y") return [`${y}-01-01`, `${y}-12-31`];
  return ["", ""];
}
function filterPanel(onChange) {   // returns html + binds after insert
  const pool = BILLS.filter(b => !!b.deleted === FILT.del);
  const html = `<div id="fPanel" class="card" style="display:${FILT.open ? "" : "none"};background:#f8f9fc">
    <div class="row"><div><label>From</label><input type="date" id="fFrom" value="${FILT.from}"></div><div><label>To</label><input type="date" id="fTo" value="${FILT.to}"></div></div>
    <div class="row" style="margin-top:6px"><button class="b sm" data-fr="m">This month</button><button class="b sm" data-fr="l">Last month</button><button class="b sm" data-fr="y">This year</button><button class="b sm" data-fr="a">All</button></div>
    ${FCOLS.map(([k, lab]) => { const vals = [...new Set(pool.map(b => fval(b, k)))].sort();
      return `<label>${lab}</label><select data-fc="${k}"><option value="">All</option>${vals.map(v => `<option ${v === FILT.col[k] ? "selected" : ""}>${esc(v)}</option>`).join("")}${FILT.col[k] && !vals.includes(FILT.col[k]) ? `<option selected>${esc(FILT.col[k])}</option>` : ""}</select>`; }).join("")}
    <button class="b sm" id="fClr" style="margin-top:10px;width:100%">✕ Clear filters</button></div>`;
  const bind = () => {
    $("#fFrom").onchange = e => { FILT.from = e.target.value; onChange(); }; $("#fTo").onchange = e => { FILT.to = e.target.value; onChange(); };
    document.querySelectorAll("[data-fr]").forEach(b => b.onclick = () => { [FILT.from, FILT.to] = presetRange(b.dataset.fr); onChange(); });
    document.querySelectorAll("[data-fc]").forEach(s => s.onchange = () => { FILT.col[s.dataset.fc] = s.value; onChange(); });
    $("#fClr").onclick = () => { FILT.col = {}; FILT.from = FILT.to = ""; FILT.month = ""; FILT.trip = ""; FILT.q = ""; onChange(); };
    $("#fTog").onclick = () => { FILT.open = !FILT.open; $("#fPanel").style.display = FILT.open ? "" : "none"; };
  };
  return {html, bind, btn: `<button class="b sm" id="fTog" style="flex:0 0 auto">⚙ Filters${nFilt() ? ` (${nFilt()})` : ""}</button>`};
}
async function renderBills() {
  const ms = months(); if (FILT.month && !ms.includes(FILT.month)) FILT.month = "";
  const rows = BILLS.filter(b => !!b.deleted === FILT.del && (!FILT.month || b.date.startsWith(FILT.month)) && (!FILT.trip || (FILT.trip === "none" ? !b.trip_id : b.trip_id == FILT.trip)) && billMatch(b) &&
    (!FILT.q || [b.receipt_no, b.description, b.category, b.person, b.payment, b.remarks, b.head, b.country].join(" ").toLowerCase().includes(FILT.q.toLowerCase())));
  const t = totals(rows), cur = curOrder(t), noPic = rows.filter(r => !r.photos.length).length, fp = filterPanel(renderBills);
  $("#main").innerHTML = `<div class="row" style="margin-bottom:8px"><select id="fMonth"><option value="">All months</option>${ms.map(m => `<option value="${m}" ${m === FILT.month ? "selected" : ""}>${mName(m)}</option>`).join("")}</select>
      <select id="fTrip"><option value="">All trips</option><option value="none" ${FILT.trip === "none" ? "selected" : ""}>No trip</option>${TRIPS.map(x => `<option value="${x.id}" ${x.id == FILT.trip ? "selected" : ""}>${esc(x.code)} ${esc(x.site)}</option>`).join("")}</select></div>
    <div class="row" style="margin-bottom:10px;align-items:center"><input id="fQ" placeholder="Search receipt, description, remarks…" value="${esc(FILT.q)}">${fp.btn}</div>${fp.html}
    <div class="cards"><div class="card"><div class="k">${FILT.del ? "Deleted bills" : "Bills"}</div><div class="v">${rows.length}</div><div class="s">${noPic ? `<span class="miss">${noPic} without photo</span>` : "all with photo"}</div></div>
      ${cur.map(c => `<div class="card"><div class="k">Total ${c}</div><div class="v" style="font-size:18px">${fmt(t[c], c)}</div></div>`).join("") || '<div class="card"><div class="k">Total</div><div class="v">–</div></div>'}</div>
    <div id="bl"></div>
    <label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="fDel" ${FILT.del ? "checked" : ""}> Show deleted bills</label>`;
  $("#fMonth").onchange = e => { FILT.month = e.target.value; renderBills(); }; $("#fTrip").onchange = e => { FILT.trip = e.target.value; renderBills(); };
  $("#fDel").onchange = e => { FILT.del = e.target.checked; renderBills(); }; fp.bind();
  let qT; $("#fQ").oninput = e => { clearTimeout(qT); qT = setTimeout(() => { FILT.q = e.target.value; renderBills().then(() => { const i = $("#fQ"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
  if (!rows.length) { $("#bl").innerHTML = `<div class="empty">${BILLS.length ? "No bills for this filter." : "No bills yet.<br>Tap <b>＋</b> to add your first bill with a photo."}</div>`; return; }
  const by = {}; [...rows].reverse().forEach(r => (by[r.date.slice(0, 7)] = by[r.date.slice(0, 7)] || []).push(r));
  // any number of bills: every bill is listed, drawn 300 at a time while scrolling; thumbnails load only when visible
  const billHtml = r => `<div class="bill" data-id="${r.id}"><div class="th" data-ph="${r.photos[0] ?? ""}">${r.photos.length ? "" : "no<br>photo"}</div>
        <div class="mid"><div class="t">${esc(r.description)}</div><div class="s">${esc(r.receipt_no)} · ${dmy(r.date)}${r.trip_id && tripById(r.trip_id) ? ` · <span class="tag">${esc(tripById(r.trip_id).code)}</span>` : ""}</div><div class="s">${esc(r.head)}</div></div>
        <div class="amt">${fmt(r.amount_cents, r.currency)}</div></div>`;
  const bl = $("#bl"), groups = Object.entries(by); let gi = 0, bi = 0, list = null;
  BL_OBS?.(); TH_OBS?.disconnect();
  TH_OBS = new IntersectionObserver(es => es.forEach(async e => { if (!e.isIntersecting) return; const th = e.target; TH_OBS.unobserve(th);
    const u = await thumb(+th.dataset.ph); if (u && th.isConnected) th.outerHTML = `<img class="th" src="${u}">`; }), {rootMargin: "400px"});
  const more = () => {
    let n = 0;
    while (gi < groups.length && n < 300) {
      const [m, rs] = groups[gi];
      if (bi === 0) { const mt = totals(rs); bl.insertAdjacentHTML("beforeend", `<div class="mhead"><span>${mName(m)}</span><span>${curOrder(mt).map(c => fmt(mt[c], c)).join(" + ")}</span></div><div class="list"></div>`); list = bl.lastElementChild; }
      const part = rs.slice(bi, bi + 300 - n); list.insertAdjacentHTML("beforeend", part.map(billHtml).join("")); n += part.length; bi += part.length;
      if (bi >= rs.length) { gi++; bi = 0; }
    }
    bl.querySelectorAll(".th[data-ph]:not([data-o])").forEach(th => { th.dataset.o = 1; if (th.dataset.ph) TH_OBS.observe(th); });
    if (gi >= groups.length) { $("#blMore")?.remove(); BL_OBS(); }
  };
  bl.insertAdjacentHTML("afterend", `<div id="blMore" class="hint" style="text-align:center;padding:14px">Loading more bills…</div>`);
  const near = () => { const s = $("#blMore"); if (!s || !bl.isConnected) return BL_OBS(); let k = 0; while ($("#blMore") && $("#blMore").getBoundingClientRect().top < innerHeight + 1500 && k++ < 50) more(); };
  window.addEventListener("scroll", near, {passive: true}); BL_OBS = () => window.removeEventListener("scroll", near);
  more(); near();
  bl.onclick = e => { const el = e.target.closest(".bill"); if (el) openBill(BILLS.find(b => b.id == el.dataset.id)); };
}
let BL_OBS = null, TH_OBS = null;

// ---------------------------------------------------------------- bill form
let FORM = null;
function dl(id, k) { return `<datalist id="${id}">${listOf(k).map(v => `<option value="${esc(v)}">`).join("")}</datalist>`; }
async function openBill(b) {
  const last = await kvGet("last", {}), country = b ? b.country : (last.country || P.home_country);
  FORM = {b, photos: b ? [...b.photos] : [], added: []};
  const RD = {seq: 0, amt: !!b, date: !!b};   // bill reading: amt/date = already typed (never overwritten)
  const auto = tripOn(b ? b.date : (last.date || today()));
  sheet(b ? `Bill ${b.receipt_no}` : `New bill · ${rno(nextSeq())}`, `
    <label>Bill photo</label><div class="row"><button class="b" id="eCam">📷 Take photo</button><button class="b" id="eLib">🖼 From photos</button></div>
    <input type="file" id="eCamF" accept="image/*" capture="environment" style="display:none"><input type="file" id="eLibF" accept="image/*,application/pdf" multiple style="display:none">
    <div class="pics" id="ePics"></div><div class="err" id="eDup"></div><div class="hint" id="eRead"></div>
    <label>Receipt / bill number</label><input id="eRno" maxlength="40" autocomplete="off"><div class="hint" id="eRnoH"></div>
    <div class="row"><div><label>Date *</label><input type="date" id="eDate" value="${b ? b.date : (last.date || today())}"></div>
      <div><label>Amount *</label><input id="eAmt" inputmode="decimal" placeholder="0.00" value="${b ? (b.amount_cents / 100).toFixed(decOf(b.currency)) : ""}"></div></div>
    <div class="row"><div><label>Country</label><select id="eCountry">${Object.keys(COUNTRIES).sort().map(c => `<option ${c === country ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
      <div><label>Currency</label><select id="eCur">${Object.keys(CURR).sort().map(c => `<option>${c}</option>`).join("")}</select></div></div>
    <div class="hint" id="eAmtF"></div>
    <label>Description *</label><input id="eDesc" list="dlDesc" autocapitalize="characters" value="${esc(b ? b.description : "")}" placeholder="e.g. LUNCH">${dl("dlDesc", "description")}
    <div class="row"><div><label>Identifier</label><input id="eCat" list="dlCat" autocapitalize="characters" value="${esc(b ? b.category : "")}">${dl("dlCat", "category")}</div>
      <div><label>Person</label><input id="ePer" list="dlPer" autocapitalize="characters" value="${esc(b ? b.person : (last.person || "SINGLE"))}">${dl("dlPer", "person")}</div></div>
    <label>Expense column *</label><select id="eHead">${HEADS.map(h => `<option>${esc(h)}</option>`).join("")}</select>
    <label>Payment</label><input id="ePay" list="dlPay" autocapitalize="characters" value="${esc(b ? b.payment : (last.payment || ""))}">${dl("dlPay", "payment")}
    <label>Trip</label><select id="eTrip"><option value="">No trip (HQ / local)</option>${TRIPS.map(t => `<option value="${t.id}">${esc(tripName(t))}</option>`).join("")}<option value="new">＋ New trip…</option></select><div class="hint" id="eTripH"></div>
    <div id="eNT" class="card" style="display:none;background:#f8f9fc;margin-top:6px"><b>New trip</b>
      <label>Site / destination *</label><input id="ntSite" list="dlSite2" autocapitalize="characters">${dl("dlSite2", "site")}
      ${tripDatesHtml("nt", "", "")}
      <label>Purpose</label><input id="ntPur"><div class="err" id="ntErr"></div>
      <div class="row" style="margin-top:8px"><button class="b p sm" id="ntSave">Create trip</button><button class="b sm" id="ntCancel">Cancel</button></div></div>
    <label>Remarks</label><textarea id="eRem">${esc(b ? b.remarks : "")}</textarea>
    <div class="err" id="eErr"></div>
    <button class="b p" id="eSave" style="width:100%;margin-top:14px">${b ? "Save changes" : "Save bill"}</button>
    ${b ? `<button class="b d" id="eDel" style="width:100%;margin-top:10px">${b.deleted ? "Restore bill" : "Delete bill"}</button>` : `<button class="b" id="eSaveNext" style="width:100%;margin-top:10px">Save and add next</button>`}`);
  $("#sheet")._dirty = false; $("#shBody").oninput = () => $("#sheet")._dirty = true;
  { const man = rnoMode() === "manual", nx = rno(nextSeq());
    $("#eRno").value = b ? b.receipt_no : (man ? "" : nx); $("#eRno").readOnly = !man; $("#eRno").placeholder = `automatic: ${nx}`;
    $("#eRnoH").textContent = man ? `Type the bill's own number, or leave it empty for the next automatic number. A number can be used only once.` : "Automatic number (to type your own: Settings → Edit details & signature → Bill number)"; }
  $("#eCur").value = b ? b.currency : (last.currency && last.country === country ? last.currency : COUNTRIES[country] || P.home_currency);
  $("#eHead").value = b ? b.head : "Food / Others";
  $("#eTrip").value = b ? (b.trip_id || "") : (auto ? auto.id : "");
  let tripTouched = !!b;
  const tripHint = () => { const t = tripById(+$("#eTrip").value), d = $("#eDate").value, out = t && (d < t.start || d > tEnd(t));
    $("#eTripH").textContent = out ? "⚠ bill date is outside this trip – on save you can extend the trip" : (!tripTouched && t ? "picked from the bill date" : ""); $("#eTripH").className = out ? "miss" : "hint"; };
  tripHint();
  $("#eDate").onchange = e => { if (e) { RD.date = true; $("#eDate").classList.remove("autofill"); } if (!tripTouched) { const t = tripOn($("#eDate").value); $("#eTrip").value = t ? t.id : ""; tripPrev = $("#eTrip").value; } tripHint(); };
  let tripPrev = $("#eTrip").value;
  $("#eTrip").onchange = () => {
    if ($("#eTrip").value === "new") {   // inline new trip: the bill being typed stays as it is
      $("#eTrip").value = tripPrev; const d = $("#eDate").value || today();
      $("#ntStart").value = d; $("#ntEnd").value = ""; $("#ntEnd").disabled = true; $("#ntOpen").checked = true; $("#ntSite").value = ""; $("#ntPur").value = ""; showErr($("#ntErr")); $("#eNT").style.display = ""; $("#ntSite").focus(); return;
    }
    tripPrev = $("#eTrip").value; tripTouched = true; tripHint();
  };
  const ntEnd = bindTripDates("nt");
  $("#ntCancel").onclick = () => { $("#eNT").style.display = "none"; };
  $("#ntSave").onclick = async () => {
    try {
      const r = await storeTrip(null, $("#ntSite").value, $("#ntStart").value, ntEnd(), $("#ntPur").value);
      await loadAll(); const t = tripById(r.tr.id);   // rebuild the list: an older open trip may just have been closed
      $("#eTrip").innerHTML = `<option value="">No trip (HQ / local)</option>${TRIPS.map(x => `<option value="${x.id}">${esc(tripName(x))}</option>`).join("")}<option value="new">＋ New trip…</option>`;
      $("#eTrip").value = t.id; tripPrev = String(t.id); tripTouched = true;
      $("#eNT").style.display = "none"; tripHint(); toast(`Trip ${r.code} created${r.added ? ` – ${r.added} earlier bill(s) joined it` : ""}`);
    } catch (e) { showErr($("#ntErr"), e); }
  };
  const amtF = () => { const v = $("#eAmt").value.trim(), c = $("#eCur").value, a = parseAmt(v), ok = a && a.fp.length <= decOf(c);
    $("#eAmtF").textContent = v ? (ok ? fmt(a.cents, c) : a ? `⚠ ${c} amounts have ${decOf(c)} decimals` : "⚠ not a valid amount") : ""; $("#eAmtF").className = v && !ok ? "miss" : "hint"; };
  $("#eAmt").oninput = () => { RD.amt = !!$("#eAmt").value.trim(); $("#eAmt").classList.remove("autofill"); amtF(); }; $("#eCur").onchange = amtF; amtF();
  $("#eCountry").onchange = () => { $("#eCur").value = COUNTRIES[$("#eCountry").value] || $("#eCur").value; amtF(); };
  $("#eDesc").onchange = () => { const v = $("#eDesc").value.trim().toUpperCase(), c = LEARN.desc_cat[v]; if (c && !$("#eCat").value) $("#eCat").value = c; $("#eHead").value = DESC_HEAD[v] || LEARN.cat_head[$("#eCat").value.trim().toUpperCase()] || $("#eHead").value; };
  $("#eCat").onchange = () => { const h = DESC_HEAD[$("#eDesc").value.trim().toUpperCase()] || LEARN.cat_head[$("#eCat").value.trim().toUpperCase()]; if (h) $("#eHead").value = h; };   // same order as the PC
  $("#eCam").onclick = () => $("#eCamF").click(); $("#eLib").onclick = () => $("#eLibF").click();
  const addF = async files => {
    const neu = [];
    for (const f of files) { try { const p = await prepPhoto(f, b ? b.id : null); FORM.added.push(p); neu.push(p); $("#sheet")._dirty = true; } catch (e) { toast(e.message, 1); } }
    pics();
    for (const p of neu) { if (b || (RD.amt && RD.date) || FORM !== F || !$("#eRead")) break; await readInto(p); }   // stop when the form was closed meanwhile   // new bill: read the bill like the PC (only empty fields are filled)
  };
  const F = FORM;
  const readInto = async p => {
    const st = (t, bad) => { if (!$("#eRead")) return; $("#eRead").textContent = t; $("#eRead").className = bad ? "miss" : "hint"; $("#eRead").style.color = bad === 2 ? "#c26a00" : ""; };   // 2 = not sure (orange)
    const my = ++RD.seq; st(`🔍 reading the bill… (a few seconds)`);
    let r; try { r = await readBill(p); } catch (e) { if (my === RD.seq && FORM === F) st(`⚠ ${e.message} – type the amount`, 1); return; }
    if (my !== RD.seq || FORM !== F || !$("#sheet").classList.contains("on")) return;   // form closed / another bill opened meanwhile
    const got = [], mark = el => el.classList.add("autofill");
    if (r.amount && !RD.amt) {
      const curOk = r.currency && CURR[r.currency]; if (curOk) $("#eCur").value = r.currency;
      $("#eAmt").value = r.amount; RD.amt = true; mark($("#eAmt")); amtF(); got.push(curOk ? "amount + currency" : `amount (⚠ currency not on the bill – check ${$("#eCur").value})`);
    }
    if (r.date && !RD.date) { $("#eDate").value = r.date; RD.date = true; mark($("#eDate")); $("#eDate").onchange(); got.push("date"); }
    if (!$("#eDesc").value.trim()) {
      const x = {desc: "", cat: $("#eCat").value.trim().toUpperCase()}; guessDesc(x, r.text || "");
      if (x.desc) { $("#eDesc").value = x.desc; if (x.cat) $("#eCat").value = x.cat; mark($("#eDesc")); $("#eDesc").onchange(); got.push("description"); }
    }
    if (got.length && r.amount && !r.sure && got[0].startsWith("amount")) st(`⚠ not sure – please check the amount on the bill (read: ${got.join(", ")}; yellow = filled automatically)`, 2);
    else if (got.length) st(`✔ read from bill: ${got.join(", ")} – please check (yellow = filled automatically)`);
    else if (!RD.amt) st("⚠ amount not found in this bill – type it", 1);
    else st("");
  };
  $("#eCamF").onchange = e => { addF([...e.target.files]); e.target.value = ""; }; $("#eLibF").onchange = e => { addF([...e.target.files]); e.target.value = ""; };
  pics();
  $("#eSave").onclick = () => saveBill(false);
  if ($("#eSaveNext")) $("#eSaveNext").onclick = () => saveBill(true);
  if ($("#eDel")) $("#eDel").onclick = async () => {
    if (!b.deleted && !confirm(`Delete bill ${b.receipt_no} (${fmt(b.amount_cents, b.currency)})?\nIt leaves the reports; you can restore it under "Show deleted bills". Its number is not reused.`)) return;
    b.deleted = b.deleted ? 0 : 1; b.updated = nowIso(); if (!b.deleted && !b.trip_id) { const t = tripOn(b.date); b.trip_id = t ? t.id : null; }
    await put("bills", b); await loadAll(); closeSheet(); render(); toast(b.deleted ? `${b.receipt_no} deleted` : `${b.receipt_no} restored`);
  };
}
async function pics() {
  const old = await Promise.all(FORM.photos.map(async id => `<div><img src="${await thumb(id)}"><button data-ro="${id}">×</button></div>`));
  const neu = FORM.added.map((p, i) => `<div><img src="${picURL(p)}"><button data-rn="${i}">×</button></div>`);
  $("#ePics").innerHTML = old.join("") + neu.join("");
  const d = FORM.added.map((p, i) => p.dup ? `⛔ SAME FILE: new photo / PDF ${i + 1} is ${p.dup} – remove it (×) unless this really is another bill.`
    : FORM.added.findIndex(x => x.jhash === p.jhash || (x.ohash && x.ohash === p.ohash)) < i ? `⛔ SAME FILE: new photo / PDF ${i + 1} is added twice – remove one (×).` : "").filter(Boolean);
  FORM.dupTxt = d.join("\n");
  $("#eDup").innerHTML = d.map(esc).join("<br>"); $("#eDup").style.display = d.length ? "block" : "none";
  $("#ePics").querySelectorAll("[data-ro]").forEach(x => x.onclick = () => { FORM.photos = FORM.photos.filter(i => i != x.dataset.ro); pics(); });
  $("#ePics").querySelectorAll("[data-rn]").forEach(x => x.onclick = () => { FORM.added.splice(+x.dataset.rn, 1); pics(); });
}
async function prepPhoto(f, skipId) {   // picture -> JPEG (PDF stays as it is) + fingerprints; .dup = text when a saved bill already has this file
  let p;
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
    const bytes = new Uint8Array(await f.arrayBuffer()); let pages = 0;
    try { pages = (await PDFLib.PDFDocument.load(bytes, {ignoreEncryption: true})).getPageCount(); } catch (e) { pages = 0; }
    if (!pages) throw new Error(`${f.name}: this PDF cannot be read`);
    p = {kind: "pdf", name: f.name, pages, blob: new Blob([bytes], {type: "application/pdf"})}; p.ohash = p.jhash = await sha(bytes);
  } else { p = await toJpeg(f); p.src = f; p.ohash = await sha(await f.arrayBuffer()); p.jhash = await sha(await p.blob.arrayBuffer()); }
  const saved = await sameFile(p, skipId);
  p.dup = saved.length ? `already saved as ${saved.map(x => `${x.receipt_no} (${dmy(x.date)}, ${x.description}${x.deleted ? ", deleted" : ""})`).join(", ")}` : "";
  return p;
}
const samePic = (a, b) => a.jhash === b.jhash || (a.ohash && a.ohash === b.ohash);
async function storePhotos(list) {   // new photos -> photo ids (with their fingerprints for the same-photo check)
  const ids = [];
  for (const p of list) { const id = await put("photos", p.kind === "pdf" ? {kind: "pdf", name: p.name, pages: p.pages, blob: p.blob, ohash: p.ohash, jhash: p.jhash} : {blob: p.blob, w: p.w, h: p.h, ohash: p.ohash, jhash: p.jhash}); ids.push(id); if (PHASH) PHASH[id] = {o: p.ohash, j: p.jhash}; }
  return ids;
}
async function newBill(o, own, ids) {   // typed number: sort number below 0 (automatic numbers keep running); empty: next automatic number
  const b = {...o, photos: ids, deleted: 0, created: nowIso(), updated: nowIso()};
  if (own) Object.assign(b, {seq: BILLS.reduce((m, x) => Math.min(m, x.seq), 0) - 1, receipt_no: own});
  else { const seq = nextSeq(); Object.assign(b, {seq, receipt_no: rno(seq)}); P.id_next = seq + 1; await kvSet("profile", P); }
  b.id = await put("bills", b); BILLS.push(b); return b;
}
async function remember(o) {   // learn + remember like the PC app
  if (o.category) { LEARN.desc_cat[o.description] = o.category; LEARN.cat_head[o.category] = o.head; await kvSet("learn", LEARN); }
  for (const [k, v] of [["description", o.description], ["category", o.category], ["person", o.person], ["payment", o.payment]]) if (v && !listOf(k).includes(v)) (LISTS[k] = LISTS[k] || []).push(v);
  await kvSet("lists", LISTS); await kvSet("last", {date: o.date, country: o.country, currency: o.currency, person: o.person, payment: o.payment});
}
async function saveBill(next) {
  const err = $("#eErr"); showErr(err);
  try {
    const cur = $("#eCur").value, d = decOf(cur), amt = parseAmt($("#eAmt").value);
    const o = {date: $("#eDate").value, description: $("#eDesc").value.trim().toUpperCase(), category: $("#eCat").value.trim().toUpperCase(), person: $("#ePer").value.trim().toUpperCase(),
      head: $("#eHead").value, country: $("#eCountry").value, currency: cur, payment: $("#ePay").value.trim().toUpperCase(), remarks: $("#eRem").value.trim(), trip_id: +$("#eTrip").value || null};
    if (!o.date) throw new Error("Please enter the date");
    if (!o.description) throw new Error("Please enter a description");
    if (!amt) throw new Error("Please enter a valid amount");
    if (amt.fp.length > d) throw new Error(`${cur} amounts have ${d} decimals`);
    o.amount_cents = amt.cents;   // exact: digits, no floating point
    const own = rnoMode() === "manual" ? cleanRno($("#eRno").value) : "";   // typed number = this bill's number; empty = automatic / unchanged
    if (own) { const x = BILLS.find(x => String(x.receipt_no).toUpperCase() === own.toUpperCase() && (!FORM.b || x.id !== FORM.b.id));
      if (x) throw new Error(`Receipt number ${own} is already used by another bill (${x.receipt_no}, ${dmy(x.date)}, ${x.description}${x.deleted ? ", deleted" : ""}). Every bill needs its own number.`); }
    if (o.date > today() && !confirm("The date is in the future. Save anyway?")) return;
    { const st = tripById(o.trip_id);   // bill outside its trip -> offer to stretch the trip (trips often last longer than planned)
      if (st && (o.date < st.start || o.date > tEnd(st))) {
        const ns = o.date < st.start ? o.date : st.start, ne = st.end && o.date > st.end ? o.date : st.end;
        if (!confirm(`The bill date ${dmy(o.date)} is outside trip ${st.code} (${dmy(st.start)} – ${tEndTxt(st)}).\n\nOK = extend the trip to ${dmy(ns)} – ${ne ? dmy(ne) : "open"}\nCancel = go back and change the bill`)) return;
        await storeTrip(st, st.site, ns, ne || "", st.purpose); await loadAll();
      } }
    if (FORM.photos.length + FORM.added.length === 0 && !confirm("No bill photo attached. Save without photo?")) return;
    const dup = BILLS.find(x => !x.deleted && x.date === o.date && x.amount_cents === o.amount_cents && x.currency === cur && (!FORM.b || x.id !== FORM.b.id));
    if (dup && !confirm(`Possible duplicate: ${dup.receipt_no} on ${dmy(dup.date)} is also ${fmt(o.amount_cents, cur)} (${dup.description}).\nSave anyway?`)) return;
    if (FORM.dupTxt && !confirm(`${FORM.dupTxt}\n\nSave anyway?`)) return;
    $("#eSave").disabled = true; if ($("#eSaveNext")) $("#eSaveNext").disabled = true;
    const ids = [...FORM.photos, ...await storePhotos(FORM.added)];
    let b = null;
    if (FORM.b) { b = Object.assign(FORM.b, o, {photos: ids, updated: nowIso()}); if (own) b.receipt_no = own; }
    if (b) b.id = await put("bills", b); else b = await newBill(o, own, ids);
    await remember(o);
    await loadAll(); toast(`${b.receipt_no} saved – ${fmt(b.amount_cents, cur)}`); $("#sheet")._dirty = false;
    if (next) openBill(null); else { closeSheet(); render(); }
  } catch (e) { showErr(err, e); $("#eSave").disabled = false; if ($("#eSaveNext")) $("#eSaveNext").disabled = false; }
}

// ---------------------------------------------------------------- 📚 Many bills: choose all photos at once, one row per bill, save all together
let MANY = [], MANY_U = 0, MANY_RUN = false;   // rows {u, pics, date, amt, country, cur, desc, cat, rno, err, st (reading status), auto (fields filled by reading), typed}
async function manyRead() {   // read the bills one after the other (phones are slow: one at a time); only empty / untouched fields are filled
  if (MANY_RUN) return; MANY_RUN = true;
  try {
    for (let r; (r = MANY.find(x => !x.read));) {
      r.read = true; r.st = "🔍 reading… (a few seconds)"; manyCard(r);
      let res = null, err = "";
      for (const p of r.pics) { try { res = await readBill(p); } catch (e) { err = e.message; break; } if (res.amount) break; }
      if (!MANY.includes(r)) continue;   // removed / joined meanwhile
      const t = r.typed || {}, mark = k => r.auto[k] = true;
      if (res) {
        if (res.amount && !r.amt.trim()) { r.amt = res.amount; mark("amt"); r.sure = !!res.sure; }
        if (res.date && !t.date) { r.date = res.date; mark("date"); }
        const curOk = res.currency && CURR[res.currency]; if (curOk && !t.cur && !t.country) { r.cur = res.currency; mark("cur"); }
        const x = {desc: r.desc.trim().toUpperCase(), cat: r.cat.trim().toUpperCase()}; guessDesc(x, res.text || "");
        if (x.desc && !r.desc.trim()) { r.desc = x.desc; mark("desc"); } if (x.cat && !r.cat.trim()) { r.cat = x.cat; mark("cat"); }
        r.st = (r.amt.trim() ? (r.auto.amt ? (r.sure ? "✔ amount read – please check" : "⚠ not sure – check the amount on the bill") : "") : "⚠ amount not found – type it") + (curOk ? "" : ` · ⚠ currency not on the bill – check (${r.cur})`);
      } else r.st = `⚠ ${err} – type it`;
      manyCard(r);
    }
  } finally { MANY_RUN = false; }
}
function manyCard(r) {   // update one bill's fields in place (no redraw: the user may be typing in another bill)
  const c = $("#mRows") && $("#mRows").querySelector(`[data-u="${r.u}"]`); if (!c) return;
  for (const k of ["date", "amt", "cur", "desc", "cat"]) { const el = c.querySelector(`[data-k=${k}]`); if (el && document.activeElement !== el) el.value = r[k]; if (el) el.classList.toggle("autofill", !!r.auto[k]); }
  const s = c.querySelector("[data-st]"); if (s) { s.textContent = r.st || ""; s.className = /⚠/.test(r.st || "") ? "miss" : "hint"; }
}
async function openMany() {
  const last = await kvGet("last", {}), country = last.country || P.home_country;
  const def = {country, cur: last.currency && last.country === country ? last.currency : COUNTRIES[country] || P.home_currency, date: last.date || today()};
  MANY = [];
  sheet("Many bills", `
    <div class="hint">Choose all bill photos at once – one photo = one bill. A bill with 2 pages: tap “⤴ same bill as above”. Amount, date, currency and description are read from each bill – please check them (yellow = filled automatically), then <b>Save all</b>.</div>
    <div class="row" style="margin-top:8px"><button class="b" id="mLib">🖼 Choose photos</button><button class="b" id="mCam">📷 Take photo</button></div>
    <input type="file" id="mLibF" accept="image/*,application/pdf" multiple style="display:none"><input type="file" id="mCamF" accept="image/*" capture="environment" style="display:none">
    <div class="hint" id="mSt"></div><div id="mRows"></div><div class="err" id="mErr"></div>
    <button class="b p" id="mSave" style="width:100%;margin-top:14px;display:none"></button>${dl("dlDesc", "description")}${dl("dlCat", "category")}`);
  $("#sheet")._dirty = false;
  const add = async files => {
    for (const [i, f] of files.entries()) {
      $("#mSt").textContent = `Preparing photo ${i + 1} of ${files.length}…`;
      try { const p = await prepPhoto(f, null); p.url = picURL(p); MANY.push({u: ++MANY_U, pics: [p], date: def.date, amt: "", country: def.country, cur: def.cur, desc: "", cat: "", rno: "", err: "", st: "waiting to be read…", auto: {}}); }
      catch (e) { toast(e.message, 1); }
    }
    $("#mSt").textContent = ""; $("#sheet")._dirty = MANY.length > 0; manyRows(); manyRead();
  };
  $("#mLib").onclick = () => $("#mLibF").click(); $("#mCam").onclick = () => $("#mCamF").click();
  for (const id of ["#mLibF", "#mCamF"]) $(id).onchange = e => { const fs = [...e.target.files]; e.target.value = ""; add(fs); };
  $("#mSave").onclick = saveMany;
}
function manyRows() {
  const man = rnoMode() === "manual", all = MANY.flatMap(r => r.pics);
  const opt = (list, v) => list.map(x => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join("");
  $("#mRows").innerHTML = MANY.map((r, i) => {
    const warn = r.pics.map(p => p.dup ? `⛔ SAME FILE: ${p.dup}` : all.findIndex(q => samePic(q, p)) < all.indexOf(p) ? "⛔ SAME FILE: chosen twice in this list – remove one (×)" : "").filter(Boolean);
    const af = k => r.auto[k] ? ' class="autofill"' : "";
    return `<div class="card" style="margin-top:10px" data-u="${r.u}">
      <div class="row" style="align-items:center"><b>Bill ${i + 1}</b>${i ? `<button class="b sm" data-join="${i}">⤴ same bill as above</button>` : ""}${r.pics.length > 1 ? `<button class="b sm" data-split="${i}">split last page</button>` : ""}<button class="b sm d" data-del="${i}" style="flex:0 0 auto">×</button></div>
      <div style="display:flex;gap:6px;overflow-x:auto;margin:6px 0">${r.pics.map(p => `<img src="${p.url}" style="height:120px;border-radius:6px">`).join("")}</div>
      ${warn.length ? `<div class="miss">${warn.map(esc).join("<br>")}</div>` : ""}<div class="${/⚠/.test(r.st || "") ? "miss" : "hint"}" data-st>${esc(r.st || "")}</div>
      <div class="row"><div><label>Date *</label><input type="date" data-i="${i}" data-k="date" value="${r.date}"${af("date")}></div><div><label>Amount *</label><input inputmode="decimal" placeholder="0.00" data-i="${i}" data-k="amt" value="${esc(r.amt)}"${af("amt")}></div></div>
      <div class="row"><div><label>Country</label><select data-i="${i}" data-k="country">${opt(Object.keys(COUNTRIES).sort(), r.country)}</select></div><div><label>Currency</label><select data-i="${i}" data-k="cur"${af("cur")}>${opt(Object.keys(CURR).sort(), r.cur)}</select></div></div>
      <label>Description *</label><input list="dlDesc" autocapitalize="characters" placeholder="e.g. LUNCH" data-i="${i}" data-k="desc" value="${esc(r.desc)}"${af("desc")}>
      <label>Identifier</label><input list="dlCat" autocapitalize="characters" data-i="${i}" data-k="cat" value="${esc(r.cat)}"${af("cat")}>
      ${man ? `<label>Receipt / bill number</label><input maxlength="40" autocomplete="off" placeholder="empty = automatic" data-i="${i}" data-k="rno" value="${esc(r.rno)}">` : ""}
      ${r.err ? `<div class="err" style="display:block">${esc(r.err)}</div>` : ""}</div>`;
  }).join("");
  $("#mRows").querySelectorAll("[data-k]").forEach(x => x.oninput = x.onchange = () => {
    const r = MANY[+x.dataset.i]; r[x.dataset.k] = x.value; $("#sheet")._dirty = true;
    (r.typed = r.typed || {})[x.dataset.k] = true; r.auto[x.dataset.k] = false; x.classList.remove("autofill");
    if (x.dataset.k === "country" && COUNTRIES[x.value]) { r.cur = COUNTRIES[x.value]; x.closest(".card").querySelector("[data-k=cur]").value = r.cur; }
  });
  $("#mRows").querySelectorAll("[data-join]").forEach(x => x.onclick = () => { const i = +x.dataset.join; MANY[i - 1].pics.push(...MANY[i].pics); MANY.splice(i, 1); manyRows(); });
  $("#mRows").querySelectorAll("[data-split]").forEach(x => x.onclick = () => { const i = +x.dataset.split, p = MANY[i].pics.pop(); MANY.splice(i + 1, 0, {...MANY[i], u: ++MANY_U, pics: [p], amt: "", rno: "", err: "", auto: {}, typed: {}, read: false, st: "waiting to be read…"}); manyRows(); manyRead(); });
  $("#mRows").querySelectorAll("[data-del]").forEach(x => x.onclick = () => { MANY.splice(+x.dataset.del, 1); manyRows(); });
  $("#mSave").style.display = MANY.length ? "" : "none"; $("#mSave").textContent = `Save all ${MANY.length} bill${MANY.length === 1 ? "" : "s"}`; $("#mSave").disabled = false;
}
async function saveMany() {
  const err = $("#mErr"); showErr(err);
  const last = await kvGet("last", {}), man = rnoMode() === "manual", seen = {}, jobs = [];
  MANY.forEach((r, i) => {   // check every bill first: nothing is saved while one is wrong
    r.err = "";
    try {
      const amt = parseAmt(r.amt), d = decOf(r.cur), desc = r.desc.trim().toUpperCase(), cat = r.cat.trim().toUpperCase() || LEARN.desc_cat[desc] || "";
      if (!r.date) throw new Error("enter the date");
      if (!amt) throw new Error("enter a valid amount");
      if (amt.fp.length > d) throw new Error(`${r.cur} amounts have ${d} decimals`);
      if (!desc) throw new Error("enter a description");
      const own = man ? cleanRno(r.rno) : "", k = own.toUpperCase();
      if (own) {
        const x = BILLS.find(b => String(b.receipt_no).toUpperCase() === k);
        if (x) throw new Error(`number ${own} is already used by another bill (${x.receipt_no}, ${dmy(x.date)}, ${x.description}${x.deleted ? ", deleted" : ""})`);
        if (seen[k]) throw new Error(`number ${own} is also typed on bill ${seen[k]}`);
        seen[k] = i + 1;
      }
      const t = tripOn(r.date);
      jobs.push({r, own, o: {date: r.date, description: desc, category: cat, person: last.person || "SINGLE", head: DESC_HEAD[desc] || LEARN.cat_head[cat] || "Food / Others",
        country: r.country, currency: r.cur, payment: last.payment || "", remarks: "", trip_id: t ? t.id : null, amount_cents: amt.cents}});
    } catch (e) { r.err = `Bill ${i + 1}: ${e.message}`; }
  });
  if (MANY.some(r => r.err)) { manyRows(); showErr(err, new Error("Nothing saved – please correct the bills marked in red")); return; }
  const all = MANY.flatMap(r => r.pics), same = MANY.flatMap((r, i) => r.pics.some(p => p.dup || all.findIndex(q => samePic(q, p)) < all.indexOf(p)) ? [`Bill ${i + 1}`] : []);
  if (same.length && !confirm(`⛔ SAME FILE on ${same.join(", ")} (see the red text).\n\nSave anyway?`)) return;
  const dups = jobs.flatMap(({o}, i) => { const x = BILLS.find(b => !b.deleted && b.date === o.date && b.amount_cents === o.amount_cents && b.currency === o.currency) ||
    jobs.slice(0, i).map(j => j.o).find(y => y.date === o.date && y.amount_cents === o.amount_cents && y.currency === o.currency);
    return x ? [`Bill ${i + 1}: ${dmy(o.date)} ${fmt(o.amount_cents, o.currency)} = ${x.receipt_no || "another bill in this list"}`] : []; });
  if (dups.length && !confirm(`Possible duplicates (same date and amount):\n${dups.join("\n")}\n\nSave anyway?`)) return;
  if (jobs.some(j => j.o.date > today()) && !confirm("A date is in the future. Save anyway?")) return;
  $("#mSave").disabled = true; const done = [];
  try {
    for (const j of jobs) {
      $("#mSave").textContent = `Saving ${done.length + 1} of ${jobs.length}…`;
      const b = await newBill(j.o, j.own, await storePhotos(j.r.pics)); await remember(j.o); done.push(b.receipt_no);
    }
  } catch (e) {   // e.g. phone storage full: the bills saved so far stay, the rest stays in the list
    MANY = MANY.slice(done.length); await loadAll(); manyRows(); showErr(err, new Error(`${done.length} saved, then: ${e.message}`)); return;
  }
  await loadAll(); $("#sheet")._dirty = false; MANY = []; closeSheet(); render();
  toast(`${done.length} bill${done.length === 1 ? "" : "s"} saved: ${done[0]}${done.length > 1 ? ` … ${done[done.length - 1]}` : ""}`);
}

// ---------------------------------------------------------------- trips
function renderTrips() {
  const act = BILLS.filter(b => !b.deleted);
  $("#main").innerHTML = `<button class="b p" id="tNew" style="width:100%;margin-bottom:10px">＋ New trip</button>` + (TRIPS.length ? [...TRIPS].reverse().map(t => {
    const rs = act.filter(b => b.trip_id === t.id), tt = totals(rs), days = tripDays(t);
    return `<div class="card" data-t="${t.id}"><div style="display:flex;justify-content:space-between"><b>${esc(t.site)}</b><span class="tag">${esc(t.code)}</span></div>
      <div class="s">${dmy(t.start)} – ${t.end ? dmy(t.end) : '<b style="color:var(--acc)">open (still on the trip)</b>'} · ${days} day${days > 1 ? "s" : ""}${t.end ? "" : " so far"} · ${rs.length} bills${t.purpose ? " · " + esc(t.purpose) : ""}</div>
      <div style="font-weight:700;margin-top:4px">${curOrder(tt).map(c => `${fmt(tt[c], c)} <span class="hint">(${fmt(Math.round(tt[c] / days), c)}/day)</span>`).join("<br>") || "–"}</div></div>`;
  }).join("") : '<div class="empty">No trips yet. A trip = HQ → site and back; bills on those days join it automatically.</div>');
  $("#tNew").onclick = () => openTrip(null);
  $("#main").querySelectorAll("[data-t]").forEach(c => c.onclick = () => openTrip(tripById(+c.dataset.t)));
}
// one place for the trip rules (used by the Trips page and by "＋ New trip" inside a bill): checks, overlap, T-yymm-n code, bills join/leave
async function storeTrip(t, site, s, e, pur) {
  site = String(site || "").trim().toUpperCase();
  e = e || "";   // "" = still on the trip, end date not known yet
  if (!site) throw new Error("Site / destination is missing"); if (!s) throw new Error("Trip start date is needed"); if (e && e < s) throw new Error("Trip end date is before the start date");
  const ee = e || "9999-12-31", ovOf = () => TRIPS.filter(x => x.start <= ee && tEnd(x) >= s && (!t || x.id !== t.id)).sort((a, b) => a.start.localeCompare(b.start))[0];
  let ov = ovOf();
  if (ov && !ov.end && ov.start < s) {   // an older trip is still open: it ends the day before this one starts (only if the user agrees)
    const ce = new Date(Date.parse(s) - 864e5).toISOString().slice(0, 10);   // date strings are UTC midnight -> exact day before
    if (!confirm(`Trip ${ov.code} (${ov.site}) is still open since ${dmy(ov.start)}.\nClose it on ${dmy(ce)} (the day before this trip)?`)) throw new Error(`Trip ${ov.code} is still open – close it first (Trips → ${ov.code} → set the end date)`);
    ov.end = ce; await put("trips", ov);
    for (const b of BILLS) if (b.trip_id === ov.id && b.date > ce) { b.trip_id = null; await put("bills", b); }
    ov = ovOf();
  }
  if (ov) throw new Error(`Dates overlap with trip ${ov.code} (${dmy(ov.start)} to ${tEndTxt(ov)}) – one day can belong to one trip only`);
  let code = t && t.start.slice(0, 7) === s.slice(0, 7) ? t.code : null;
  if (!code) { const pre = `T-${s.slice(2, 4)}${s.slice(5, 7)}-`, used = await kvGet("tripcodes", []); const ns = [...used, ...TRIPS.map(x => x.code)].filter(c => c.startsWith(pre)).map(c => +c.slice(pre.length)); code = pre + (Math.max(0, ...ns) + 1); await kvSet("tripcodes", [...used, code]); }
  const tr = Object.assign(t || {uid: newUid()}, {site, start: s, end: e, purpose: String(pur || "").trim(), code}); tr.id = await put("trips", tr);
  let moved = 0, added = 0;
  for (const b of BILLS) {
    if (b.trip_id === tr.id && (b.date < s || b.date > ee)) { const o = TRIPS.find(x => x.id !== tr.id && x.start <= b.date && tEnd(x) >= b.date); b.trip_id = o ? o.id : null; await put("bills", b); moved++; }
    else if (!b.trip_id && !b.deleted && b.date >= s && b.date <= ee) { b.trip_id = tr.id; await put("bills", b); added++; }
  }
  if (!listOf("site").includes(site)) { (LISTS.site = LISTS.site || []).push(site); await kvSet("lists", LISTS); }
  return {tr, code, added, moved};
}
function openTrip(t) {
  sheet(t ? `Trip ${t.code}` : "New trip", `<label>Site / destination *</label><input id="tSite" list="dlSite" autocapitalize="characters" value="${esc(t ? t.site : "")}">${dl("dlSite", "site")}
    ${tripDatesHtml("t", t ? t.start : today(), t ? t.end : "")}
    <label>Purpose</label><input id="tPur" value="${esc(t ? t.purpose : "")}"><div class="err" id="tErr"></div>
    <button class="b p" id="tSave" style="width:100%;margin-top:14px">Save trip</button>${t ? '<button class="b d" id="tDel" style="width:100%;margin-top:10px">Delete trip</button>' : ""}`);
  const tEndV = bindTripDates("t");
  $("#tSave").onclick = async () => {
    try {
      const r = await storeTrip(t, $("#tSite").value, $("#tStart").value, tEndV(), $("#tPur").value);
      await loadAll(); closeSheet(); render(); toast(`Trip ${r.code} saved${r.added ? ` – ${r.added} bill(s) added` : ""}${r.moved ? ` – ${r.moved} bill(s) outside the dates removed` : ""}`);
    } catch (e) { showErr($("#tErr"), e); }
  };
  if ($("#tDel")) $("#tDel").onclick = async () => {
    if (!confirm(`Delete trip ${t.code}?\nIts bills are NOT deleted – they become "No trip".`)) return;
    for (const b of BILLS.filter(b => b.trip_id === t.id)) { b.trip_id = null; await put("bills", b); }
    await del("trips", t.id); await loadAll(); closeSheet(); render(); toast("Trip deleted");
  };
}

// ---------------------------------------------------------------- analysis
let ACUR = null;
function hbars(obj, cur) { const e = Object.entries(obj).sort((a, b) => b[1] - a[1]), mx = Math.max(1, ...e.map(x => x[1])); return e.map(([k, v]) => `<div class="hb"><span class="l">${esc(k)}</span><span class="bar"><i style="width:${v / mx * 100}%"></i></span><span class="n">${fmt(v, cur)}</span></div>`).join(""); }
const tripDays = t => Math.round((Date.parse(t.end || (today() > t.start ? today() : t.start)) - Date.parse(t.start)) / 864e5) + 1;   // leave + return day both count; open trip = up to today (same as PC)
function renderAna() {
  // same filters as the Bills page (month, trip, column filters, dates) – like the PC, where the Bills filters drive the analysis
  const act = BILLS.filter(b => !b.deleted && (!FILT.month || b.date.startsWith(FILT.month)) && (!FILT.trip || (FILT.trip === "none" ? !b.trip_id : b.trip_id == FILT.trip)) && billMatch(b));
  const t = totals(act), curs = curOrder(t), fp = filterPanel(renderAna), nAll = BILLS.filter(b => !b.deleted).length;
  const head = `<div class="row" style="margin-bottom:8px;align-items:center"><div class="hint" style="flex:1">${act.length} of ${nAll} bills${FILT.month ? ` · ${mName(FILT.month)}` : ""}${FILT.trip ? ` · ${FILT.trip === "none" ? "no trip" : esc((tripById(+FILT.trip) || {}).code || "")}` : ""}${FILT.from || FILT.to ? ` · ${dmy(FILT.from) || "start"} → ${dmy(FILT.to) || "today"}` : ""}</div>${fp.btn}</div>${fp.html}`;
  if (!curs.length) { $("#main").innerHTML = head + `<div class="empty">${nAll ? "No bills for this filter." : "No bills yet."}</div>`; fp.bind(); return; }
  if (!curs.includes(ACUR)) ACUR = curs[0];
  const rs = act.filter(b => b.currency === ACUR), T = t[ACUR], sum = key => { const o = {}; rs.forEach(r => { const k = key(r); o[k] = (o[k] || 0) + r.amount_cents; }); return o; };
  const trips = {}; rs.forEach(r => { const tr = tripById(r.trip_id); if (!tr) return; const k = `${tr.code} · ${tr.site}`; trips[k] = trips[k] || {v: 0, n: 0, d: tripDays(tr)}; trips[k].v += r.amount_cents; trips[k].n++; });
  const tl = Object.entries(trips), tripSpend = tl.reduce((a, [, x]) => a + x.v, 0), tripDaysSum = tl.reduce((a, [, x]) => a + x.d, 0);
  const perDay = Object.fromEntries(tl.map(([k, x]) => [`${k} (${x.d} d)`, Math.round(x.v / x.d)]));
  const card = (k, v, s) => `<div class="card"><div class="k">${k}</div><div class="v" style="font-size:18px">${v}</div><div class="s">${s}</div></div>`;
  $("#main").innerHTML = head + `${curs.length > 1 ? `<div class="seg">${curs.map(c => `<button data-c="${c}" class="${c === ACUR ? "on" : ""}">${c}</button>`).join("")}</div><div class="hint" style="margin:-4px 0 8px">Different currencies are never added together.</div>` : ""}
    <div class="cards">${card(`Total spent (${ACUR})`, fmt(T, ACUR), `${rs.length} bills`)}${card("Trips", tl.length, `${tripDaysSum} days on site`)}
      ${card("Average per trip", tl.length ? fmt(Math.round(tripSpend / tl.length), ACUR) : "–", "trip bills only")}${card("Average per trip day", tripDaysSum ? fmt(Math.round(tripSpend / tripDaysSum), ACUR) : "–", tripDaysSum ? `${fmt(tripSpend, ACUR)} ÷ ${tripDaysSum} days` : "")}
      ${card("HQ / local (no trip)", fmt(T - tripSpend, ACUR), `${T ? (x => x.toFixed(x < 10 ? 1 : 0))((T - tripSpend) * 100 / T) : 0} % of total`)}</div>
    <div class="card"><b>Spent per trip</b>${hbars(sum(r => tripById(r.trip_id) ? `${tripById(r.trip_id).code} · ${tripById(r.trip_id).site}` : "No trip (HQ / local)"), ACUR)}</div>
    <div class="card"><b>Cost per day on site, per trip</b>${tl.length ? hbars(perDay, ACUR) : '<div class="hint">No trips in this selection.</div>'}<div class="hint">Trip total ÷ trip days (leave day and return day both count).</div></div>
    <div class="card"><b>By expense column</b>${hbars(sum(r => r.head), ACUR)}</div>
    <div class="card"><b>By identifier</b>${hbars(sum(r => r.category || "(none)"), ACUR)}</div>
    <div class="card"><b>By site</b>${hbars(sum(r => tripById(r.trip_id) ? tripById(r.trip_id).site : "HQ / local"), ACUR)}</div>
    <div class="card"><b>By month</b>${hbars(sum(r => mName(r.date.slice(0, 7))), ACUR)}</div>
    <div class="card"><b>By payment</b>${hbars(sum(r => r.payment || "(not set)"), ACUR)}</div>
    <div class="card"><b>Biggest bills</b>${[...rs].sort((a, b) => b.amount_cents - a.amount_cents).slice(0, 8).map(r => `<div class="hb"><span class="l">${esc(r.receipt_no)} ${dmy(r.date)} ${esc(r.description)}</span><span class="n" style="width:auto;margin-left:auto">${fmt(r.amount_cents, ACUR)}</span></div>`).join("")}</div>`;
  $("#main").querySelectorAll("[data-c]").forEach(b => b.onclick = () => { ACUR = b.dataset.c; renderAna(); }); fp.bind();
}

// ---------------------------------------------------------------- export (company PDF, made on the phone)
async function renderExport() {
  const act = BILLS.filter(b => !b.deleted), m = today().slice(0, 7), le = await kvGet("lastexp", null);
  const f = act.length ? act[0].date : today(), to = act.length ? act[act.length - 1].date : today();
  $("#main").innerHTML = `<div class="card"><b>Expense report (PDF)</b><div class="hint">Company expense-report format: all 14 expense columns, totals per currency, your signature, and every bill photo on the pages after the sheet.</div>
    ${le ? `<div class="s" id="xLast" style="margin-top:6px">Last PDF: ${dmy(le.from)} – ${dmy(le.to)} · ${le.bills} bills · made ${dmy(le.at.slice(0, 10))} ${le.at.slice(11, 16)}</div>` : ""}
    <label>Bills of</label><select id="xTrip"><option value="">All bills in the dates</option><option value="none">Only bills without trip</option>${TRIPS.map(t => `<option value="${t.id}">Trip ${esc(tripName(t))}</option>`).join("")}</select>
    <div class="row"><div><label>From</label><input type="date" id="xFrom" value="${m}-01"></div><div><label>To</label><input type="date" id="xTo" value="${today()}"></div></div>
    <div class="row" style="margin-top:6px"><button class="b sm" data-r="m">This month</button><button class="b sm" data-r="l">Last month</button><button class="b sm" data-r="a">All</button></div>
    <label>Purpose</label><input id="xPur" value="${esc(P.purpose || "")}">
    <label>Date of submission</label><input type="date" id="xSub" value="${today()}">
    <div id="xPrev" class="card" style="margin-top:10px;background:#f8f9fc"></div><div id="xRates"></div><div class="err" id="xErr"></div>
    <button class="b p" id="xGo" style="width:100%;margin-top:12px">📤 Create PDF and share</button>
    <button class="b" id="xGoX" style="width:100%;margin-top:8px">📊 Create Excel and share</button>
    <div class="hint" style="margin-top:6px">Excel = the same expense sheet with live totals, plus a Receipts sheet with the bill photos.</div></div>`;
  const prev = () => {
    const rows = exportRows(), t = totals(rows), foreign = Object.keys(t).filter(c => c !== P.home_currency), typed = {};
    document.querySelectorAll("[data-rate]").forEach(i => typed[i.dataset.rate] = i.value);
    $("#xPrev").innerHTML = `<b>${rows.length} bills</b>${curOrder(t).map(c => ` · ${fmt(t[c], c)}`).join("")}${(() => { const np = rows.filter(r => !r.photos.length); return np.length ? `<div class="miss">⚠ ${np.length} without photo: ${np.slice(0, 20).map(r => r.receipt_no).join(", ")}${np.length > 20 ? ` … and ${np.length - 20} more` : ""}</div>` : ""; })()}`;
    $("#xRates").innerHTML = foreign.length ? `<label>Optional: exchange rate to ${P.home_currency} (fill all for a converted total)</label>` + foreign.map(c => `<div class="row" style="align-items:center"><span style="flex:0 0 70px">1 ${c} =</span><input data-rate="${c}" inputmode="decimal" value="${esc(typed[c] || "")}"><span style="flex:0 0 40px">${P.home_currency}</span></div>`).join("") : "";
  };
  $("#xTrip").onchange = () => { const t = tripById(+$("#xTrip").value); if (t) { $("#xFrom").value = t.start; $("#xTo").value = t.end || today(); $("#xPur").value = `${t.site}${t.purpose ? " – " + t.purpose : ""} (${t.code})`; } prev(); };
  ["#xFrom", "#xTo"].forEach(s => $(s).onchange = prev);
  $("#main").querySelectorAll("[data-r]").forEach(b => b.onclick = () => { const d = new Date(), y = d.getFullYear(), mo = d.getMonth(), iso = x => { x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
    if (b.dataset.r === "m") { $("#xFrom").value = iso(new Date(y, mo, 1)); $("#xTo").value = iso(new Date(y, mo + 1, 0)); }
    if (b.dataset.r === "l") { $("#xFrom").value = iso(new Date(y, mo - 1, 1)); $("#xTo").value = iso(new Date(y, mo, 0)); }
    if (b.dataset.r === "a") { $("#xFrom").value = f; $("#xTo").value = to; } prev(); });
  prev();
  const reset = () => { $("#xGo").disabled = $("#xGoX").disabled = false; $("#xGo").textContent = "📤 Create PDF and share"; $("#xGoX").textContent = "📊 Create Excel and share"; };
  $("#xGo").onclick = () => doExport("pdf").catch(e => showErr($("#xErr"), e)).finally(reset);
  $("#xGoX").onclick = () => doExport("xlsx").catch(e => showErr($("#xErr"), e)).finally(reset);
}
function exportRows() {
  const f = $("#xFrom").value, t = $("#xTo").value, tr = $("#xTrip").value;
  return BILLS.filter(b => !b.deleted && (!f || b.date >= f) && (!t || b.date <= t) && (!tr || (tr === "none" ? !b.trip_id : b.trip_id == tr)));
}
async function imgBytes(src, maxW) {   // any image URL -> JPEG bytes on white (for logo / signature)
  const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
  const sc = Math.min(1, maxW / img.naturalWidth), w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
  const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
  const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.9)); return {bytes: new Uint8Array(await blob.arrayBuffer()), w, h};
}
async function doExport(kind = "pdf") {
  showErr($("#xErr"));
  const f = $("#xFrom").value, to = $("#xTo").value; if (f && to && f > to) throw new Error("From date is after To date");
  const rows = exportRows(); if (!rows.length) throw new Error("No bills in this date range");
  const rates = {}; let bad = false; document.querySelectorAll("[data-rate]").forEach(i => { const v = i.value.replace(",", ".").trim(); if (v) { if (!(Number(v) > 0)) bad = true; rates[i.dataset.rate] = v; } });
  if (bad) throw new Error("An exchange rate is not a valid number");
  const need = document.querySelectorAll("[data-rate]").length; if (Object.keys(rates).length && Object.keys(rates).length < need) throw new Error("Fill every exchange rate, or leave all empty");
  $("#xGo").disabled = $("#xGoX").disabled = true; $(kind === "pdf" ? "#xGo" : "#xGoX").textContent = kind === "pdf" ? "Creating PDF…" : "Creating Excel…";
  const home = P.home_currency, curs = [...new Set(rows.map(r => r.currency))].sort((a, b) => (a !== home) - (b !== home) || a.localeCompare(b));
  const conv = Object.keys(rates).length > 0 && curs.every(c => c === home || rates[c]) && curs.some(c => c !== home);
  const R = {p: P, HEADS, home, rates, curs, conv, from: f || rows[0].date, to: to || rows[rows.length - 1].date, purpose: $("#xPur").value, subdate: $("#xSub").value || today()};
  R.rows = [];
  for (const r of rows) {
    const t = tripById(r.trip_id), photos = [];
    for (const id of r.photos) { const ph = await getK("photos", id); if (ph) photos.push({bytes: new Uint8Array(await ph.blob.arrayBuffer()), w: ph.w, h: ph.h, kind: ph.kind || "image", name: ph.name || ""}); }
    R.rows.push({...r, trip_code: t ? t.code : null, trip_site: t ? t.site : null, trip_start: t ? t.start : null, trip_end: t ? t.end : null, photos,
                 conv_cents: conv ? (r.currency === home ? r.amount_cents : convCents(r.amount_cents, rates[r.currency])) : null});
  }
  const groups = {}; R.rows.forEach(r => { const k = r.trip_id || 0; (groups[k] = groups[k] || {code: r.trip_code || "No trip", site: r.trip_site || "HQ / local (no trip)", start: r.trip_start, end: r.trip_end, rows: []}).rows.push(r); });
  R.trips = Object.values(groups).sort((a, b) => (a.start === null) - (b.start === null) || (a.start || "").localeCompare(b.start || "") || a.code.localeCompare(b.code));
  R.trip_page = false;   // trip-wise summary not wanted in the export (user, 19 Dec 2026) – same on the PC
  // v2 adds what the PC needs to import the bills as its own: permanent ids, trip, remarks, and which PDF images are each bill's photos
  R.payload = {app: "Alpex", version: 2, employee: P.name, from: R.from, to: R.to, source: "Alpex mobile",
    profile: {id_prefix: P.id_prefix, id_sep: P.id_sep, id_digits: P.id_digits, home_currency: home},
    bills: R.rows.map(r => { const t = tripById(r.trip_id); return {uid: r.uid, seq: r.seq, receipt: r.receipt_no, date: r.date, description: r.description, identifier: r.category || "", person: r.person || "",
      head: r.head, currency: r.currency, amount_cents: r.amount_cents, trip: r.trip_code || "", country: r.country || "", payment: r.payment || "", remarks: r.remarks || "",
      trip_info: t ? {uid: t.uid, code: t.code, site: t.site, start: t.start, end: t.end, purpose: t.purpose || ""} : null, photos: []}; }),
    deleted: BILLS.filter(b => b.deleted).map(b => b.uid)};
  R.logo = await imgBytes("logo.jpg", 1000); R.sig = P.signature ? await imgBytes(P.signature, 600) : null;
  const tsel = $("#xTrip").value && $("#xTrip").value !== "none" ? tripById(+$("#xTrip").value).code + "_" : "";
  const base = `Expenses_${P.name.replace(/[^A-Za-z0-9]+/g, "_")}_${tsel}${R.from}_to_${R.to}`;
  let file, name;
  if (kind === "xlsx") {
    const blob = await buildXlsx(R); name = base + ".xlsx";
    file = new File([blob], name, {type: blob.type}); window.LAST_XLSX = {name, bytes: new Uint8Array(await blob.arrayBuffer())};
  } else {
    const pdf = await buildReport(R); name = base + ".pdf";
    await kvSet("lastexp", {from: R.from, to: R.to, bills: R.rows.length, at: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19)});   // local time for display
    file = new File([pdf], name, {type: "application/pdf"}); window.LAST_PDF = {name, bytes: pdf};
  }
  P.purpose = R.purpose; await kvSet("profile", P);
  if (await giveFile(file)) toast(`${name} created`);
}
// hand a file to the user: Android app = saved in Downloads + share sheet; browsers = share sheet or download. false = user cancelled
async function giveFile(file) {
  if (window.AlpexAndroid) {   // the Android app (APK) passes the file in pieces to the phone
    const bytes = new Uint8Array(await file.arrayBuffer()), id = AlpexAndroid.begin(file.name, file.type || "application/octet-stream");
    for (let i = 0; i < bytes.length; i += 786432) { let s = ""; const part = bytes.subarray(i, i + 786432); for (let j = 0; j < part.length; j += 8192) s += String.fromCharCode.apply(null, part.subarray(j, j + 8192)); AlpexAndroid.chunk(id, btoa(s)); }
    AlpexAndroid.end(id); return true;
  }
  if (navigator.canShare && navigator.canShare({files: [file]})) { try { await navigator.share({files: [file], title: file.name}); return true; } catch (e) { if (e.name === "AbortError") return false; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
// Android Back button: close an open form first (asks if something was typed); true = handled
window.alpexBack = () => { if (!$("#sheet").classList.contains("on")) return false; $("#shBack").click(); return true; };

// ---------------------------------------------------------------- settings, backup / restore
async function renderSet() {
  const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  const standalone = window.navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  $("#main").innerHTML = `<div class="card"><b>My details</b><div class="s">${esc(P.title)} ${esc(P.name)} · ${esc(P.position)}<br>${esc(P.email)} · numbers ${esc(rno(nextSeq()))} next</div><button class="b sm" id="sEdit" style="margin-top:8px">Edit details &amp; signature</button></div>
    <div class="card"><b>Keep your data safe</b><div class="hint">Everything is stored only on this phone. ${window.AlpexAndroid ? "Uninstalling the Alpex app deletes its data – save a backup first. " : standalone ? "" : (/Android/i.test(navigator.userAgent) ? "<b class='miss'>Install Alpex on the Home screen</b> (Chrome menu ⋮ → Install app / Add to Home screen) – the browser can clear website data of sites that are not installed. " : "<b class='miss'>Add Alpex to the Home Screen</b> (Share ⬆ → Add to Home Screen) – iPhone can clear website data that is not on the Home Screen. ")}Save a backup now and then (e.g. to OneDrive).</div>
      <div class="s" style="margin:6px 0">${BILLS.length} bills · ${TRIPS.length} trips${est ? ` · ${(est.usage / 1048576).toFixed(1)} MB used` : ""} · ${persisted ? "✔ storage protected" : "storage not protected yet"}</div>
      <div class="row"><button class="b" id="sBak">💾 Save backup</button><button class="b" id="sRes">♻ Restore backup</button></div><input type="file" id="sResF" accept=".json,application/json" style="display:none">
      <div class="hint" id="sMsg"></div></div>
    <div class="card"><b>About</b><div class="hint">Alpex – works without internet; your data stays on this device. Bill numbers ${esc(P.id_prefix)}${esc(P.id_sep)}… continue from ${esc(rno(nextSeq()))}. Add bills on ONE device only; to work on another device (e.g. the PC), Save backup here and Restore it there.</div></div>`;
  if (!persisted && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  $("#sEdit").onclick = () => {
    sheet("My details", profileHTML(P) + '<button class="b p" id="pSave" style="width:100%;margin-top:14px">Save</button>');
    const get = bindProfile(P);
    $("#pSave").onclick = async () => { try { const o = get(); P = {...P, ...o}; await kvSet("profile", P); closeSheet(); start(); toast("Saved"); } catch (e) { showErr($("#pErr"), e); } };
  };
  $("#sBak").onclick = backup; $("#sRes").onclick = () => $("#sResF").click();
  $("#sResF").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) restore(f).catch(er => toast(er.message, 1)); };
}
const b64 = async blob => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
async function backup() {
  const msg = t => { const e = $("#sMsg"); if (e) e.textContent = t; };
  msg("Preparing backup…");
  const photos = []; for (const p of await getAll("photos")) photos.push({id: p.id, w: p.w, h: p.h, kind: p.kind, name: p.name, pages: p.pages, data: await b64(p.blob)});
  const kv = await new Promise((ok, bad) => { const o = {}, t = DBH.transaction("kv"), c = t.objectStore("kv").openCursor();   // EVERY setting (profile + signature, lists, trip codes, last PDF …)
    c.onsuccess = () => { const r = c.result; if (r) { o[r.key] = r.value; r.continue(); } }; t.oncomplete = () => ok(o); t.onerror = () => bad(t.error); });
  const data = JSON.stringify({app: "Alpex-mobile-backup", version: 2, saved: nowIso(), kv, bills: await getAll("bills"), trips: await getAll("trips"), photos});
  const name = `Alpex_backup_${today()}.json`, file = new File([data], name, {type: "application/json"});
  msg(`${BILLS.length} bills, ${TRIPS.length} trips, ${photos.length} photos – ${(data.length / 1048576).toFixed(1)} MB`);
  await giveFile(file);
}
async function restore(f) {
  PHASH = null;   // photo ids change with the backup
  let d; try { d = JSON.parse(await f.text()); } catch { throw new Error("This is not an Alpex backup file – nothing was changed"); }
  if (!d || d.app !== "Alpex-mobile-backup") throw new Error("This is not an Alpex backup file");
  if (!Array.isArray(d.bills) || !Array.isArray(d.trips) || !Array.isArray(d.photos) || !d.kv || !d.kv.profile) throw new Error("The backup file is incomplete – nothing was changed");
  if (!confirm(`Restore backup of ${d.saved.slice(0, 10)} (${d.bills.length} bills, ${d.trips.length} trips, ${d.photos.length} photos)?\nThe data now on this phone is REPLACED.`)) return;
  // 1) read and check EVERYTHING first – a broken file must never leave the phone half-empty
  const photos = []; for (const p of d.photos) { const blob = await (await fetch(p.data)).blob(); if (!blob.size) throw new Error(`Photo ${p.id} in the backup is damaged – nothing was changed`); photos.push(p.kind === "pdf" ? {id: p.id, kind: "pdf", name: p.name, pages: p.pages, blob} : {id: p.id, w: p.w, h: p.h, blob}); }
  const ids = new Set(photos.map(p => p.id)), lost = d.bills.filter(b => (b.photos || []).some(i => !ids.has(i)));
  if (lost.length) throw new Error(`${lost.length} bill(s) point to photos missing from the backup (e.g. ${lost[0].receipt_no}) – nothing was changed`);
  // 2) replace all data in ONE transaction: either everything is restored or nothing changes
  await new Promise((ok, bad) => { const t = DBH.transaction(["bills", "trips", "photos", "kv"], "readwrite");
    for (const st of ["bills", "trips", "photos", "kv"]) t.objectStore(st).clear();
    photos.forEach(p => t.objectStore("photos").put(p)); d.bills.forEach(b => t.objectStore("bills").put(b)); d.trips.forEach(x => t.objectStore("trips").put(x));
    for (const [k, v] of Object.entries(d.kv)) if (v !== null) t.objectStore("kv").put(v, k);
    t.oncomplete = ok; t.onerror = t.onabort = () => bad(new Error("Restore failed – the phone kept its old data (" + (t.error && t.error.message) + ")")); });
  await loadAll(); start(); toast(`Restored ${d.bills.length} bills, ${d.trips.length} trips, ${photos.length} photos`);
}

// ---------------------------------------------------------------- boot
(async () => {
  try { await openDB(); await loadAll(); } catch (e) { $("#main").innerHTML = `<div class="card miss">Storage is not available: ${esc(e.message)}. Turn off Private Browsing.</div>`; return; }
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    // a new version was downloaded -> show it now (not only at the next start); never while a form is open
    const had = !!navigator.serviceWorker.controller; let done = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!had || done) return; done = true;
      if (!$("#sheet").classList.contains("on")) location.reload(); else toast("Alpex was updated – close and open the app to see the new version");
    });
    navigator.serviceWorker.register("sw.js").then(r => r.update()).catch(() => {});
    readerWarm();   // bill reader files -> kept on the phone for reading bills without internet
  }
  P ? start() : register();
})();
