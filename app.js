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

let P = null, BILLS = [], TRIPS = [], LISTS = {}, LEARN = null, VIEW = "bills", FILT = {month: "", q: "", trip: "", del: false};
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
const nextSeq = () => Math.max(+P.id_next || 1, ...BILLS.map(b => b.seq + 1));
const tripOn = d => TRIPS.find(t => t.start <= d && t.end >= d);
const tripById = id => TRIPS.find(t => t.id === id);
const tripName = t => `${t.code} · ${t.site} (${dmy(t.start)} – ${dmy(t.end)})`;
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
const photoURL = {}; async function thumb(id) { if (photoURL[id]) return photoURL[id]; const p = await getK("photos", id); return p ? (photoURL[id] = URL.createObjectURL(p.blob)) : ""; }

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
    <label>Supervisor (signs the report)</label><input id="pSup" value="${esc(p.supervisor ?? "Mr. Clemens Pizzinini")}">
    <label>Company</label><input id="pComp" value="${esc(p.company ?? "Alpitronic India Private Limited")}">
    <label>Company address</label><input id="pAddr" value="${esc(p.company_address ?? "B wing Sr. No. 210/3, Lunkad Sky Cruise, Konark Nagar, Pune, 411014")}">
    <label>Home country (report currency)</label><select id="pCountry">${countries.map(c => `<option ${c === (p.home_country || "India") ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
    <label>Bill number format</label><div class="row"><input id="pPre" maxlength="8" placeholder="GS" value="${esc(p.id_prefix)}"><select id="pSep">${["-", "/", "_", ""].map(s => `<option value="${s}" ${s === (p.id_sep ?? "-") ? "selected" : ""}>${s || "none"}</option>`).join("")}</select>
      <select id="pDig">${[1, 2, 3, 4, 5, 6].map(n => `<option ${n == (p.id_digits || 3) ? "selected" : ""}>${n}</option>`).join("")}</select><input id="pNext" type="number" inputmode="numeric" min="1" value="${esc(p.id_next || 1)}"></div>
    <div class="hint">prefix · separator · digits · ${P ? "next number" : "start number"} → <b id="pPrev"></b></div>
    <label>Signature *</label><div class="hint">Sign with your finger, or upload a photo / picture of your signature.</div><canvas class="sig" id="pSig"></canvas>
    <div class="row" style="margin-top:6px"><button class="b sm" id="pSigUp">📷 Upload signature picture</button><button class="b sm" id="pSigClr">Clear signature</button></div>
    <input type="file" id="pSigF" accept="image/*" style="display:none"><div class="err" id="pSigErr"></div>
    <div class="err" id="pErr"></div>`;
}
function bindProfile(p) {
  const prev = () => { const n = +$("#pNext").value || 1, pre = ($("#pPre").value || "XX").toUpperCase(), s = $("#pSep").value, d = +$("#pDig").value; $("#pPrev").textContent = `${pre}${s}${String(n).padStart(d, "0")}, ${pre}${s}${String(n + 1).padStart(d, "0")} …`; };
  let auto = !p.id_prefix;
  $("#pName").oninput = () => { if (auto) $("#pPre").value = $("#pName").value.trim().split(/\s+/).filter(Boolean).map(w => w[0]).join("").slice(0, 3).toUpperCase(); prev(); };
  $("#pPre").oninput = () => { auto = false; prev(); }; ["#pSep", "#pDig", "#pNext"].forEach(s => $(s).oninput = prev); prev();
  const sig = sigPad($("#pSig"), p.signature); $("#pSigClr").onclick = () => { sig.clear(); showErr($("#pSigErr")); };
  $("#pSigUp").onclick = () => $("#pSigF").click();
  $("#pSigF").onchange = async e => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; showErr($("#pSigErr"));
    try { sig.set(await sigFromFile(f)); } catch (er) { showErr($("#pSigErr"), er); } };
  return () => {
    const o = {title: $("#pTitle").value, name: $("#pName").value.trim(), position: $("#pPos").value.trim(), email: $("#pMail").value.trim(), supervisor: $("#pSup").value.trim(),
      company: $("#pComp").value.trim(), company_address: $("#pAddr").value.trim(), home_country: $("#pCountry").value, id_prefix: $("#pPre").value.trim().toUpperCase(),
      id_sep: $("#pSep").value, id_digits: +$("#pDig").value, id_next: +$("#pNext").value || 1, signature: sig.get(), purpose: p.purpose || ""};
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
$("#fab").onclick = () => openBill(null);
function render() {
  $("#fab").style.display = VIEW === "bills" || VIEW === "trips" ? "" : "none";
  ({bills: renderBills, trips: renderTrips, ana: renderAna, export: renderExport, set: renderSet})[VIEW]();
}
const months = () => [...new Set(BILLS.filter(b => !b.deleted).map(b => b.date.slice(0, 7)))].sort().reverse();
const mName = ym => { const [y, m] = ym.split("-"); return `${MONS[+m - 1]} ${y}`; };
async function renderBills() {
  const ms = months(); if (FILT.month && !ms.includes(FILT.month)) FILT.month = "";
  const rows = BILLS.filter(b => !!b.deleted === FILT.del && (!FILT.month || b.date.startsWith(FILT.month)) && (!FILT.trip || (FILT.trip === "none" ? !b.trip_id : b.trip_id == FILT.trip)) &&
    (!FILT.q || [b.receipt_no, b.description, b.category, b.remarks, b.head, b.country].join(" ").toLowerCase().includes(FILT.q.toLowerCase())));
  const t = totals(rows), cur = curOrder(t), noPic = rows.filter(r => !r.photos.length).length;
  $("#main").innerHTML = `<div class="row" style="margin-bottom:8px"><select id="fMonth"><option value="">All months</option>${ms.map(m => `<option value="${m}" ${m === FILT.month ? "selected" : ""}>${mName(m)}</option>`).join("")}</select>
      <select id="fTrip"><option value="">All trips</option><option value="none" ${FILT.trip === "none" ? "selected" : ""}>No trip</option>${TRIPS.map(x => `<option value="${x.id}" ${x.id == FILT.trip ? "selected" : ""}>${esc(x.code)} ${esc(x.site)}</option>`).join("")}</select></div>
    <input id="fQ" placeholder="Search receipt, description, remarks…" value="${esc(FILT.q)}" style="margin-bottom:10px">
    <div class="cards"><div class="card"><div class="k">${FILT.del ? "Deleted bills" : "Bills"}</div><div class="v">${rows.length}</div><div class="s">${noPic ? `<span class="miss">${noPic} without photo</span>` : "all with photo"}</div></div>
      ${cur.map(c => `<div class="card"><div class="k">Total ${c}</div><div class="v" style="font-size:18px">${fmt(t[c], c)}</div></div>`).join("") || '<div class="card"><div class="k">Total</div><div class="v">–</div></div>'}</div>
    <div id="bl"></div>
    <label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="fDel" ${FILT.del ? "checked" : ""}> Show deleted bills</label>`;
  $("#fMonth").onchange = e => { FILT.month = e.target.value; renderBills(); }; $("#fTrip").onchange = e => { FILT.trip = e.target.value; renderBills(); };
  $("#fDel").onchange = e => { FILT.del = e.target.checked; renderBills(); };
  let qT; $("#fQ").oninput = e => { clearTimeout(qT); qT = setTimeout(() => { FILT.q = e.target.value; renderBills().then(() => { const i = $("#fQ"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
  if (!rows.length) { $("#bl").innerHTML = `<div class="empty">${BILLS.length ? "No bills for this filter." : "No bills yet.<br>Tap <b>＋</b> to add your first bill with a photo."}</div>`; return; }
  const by = {}; [...rows].reverse().forEach(r => (by[r.date.slice(0, 7)] = by[r.date.slice(0, 7)] || []).push(r));
  let html = ""; for (const [m, rs] of Object.entries(by)) {
    const mt = totals(rs);
    html += `<div class="mhead"><span>${mName(m)}</span><span>${curOrder(mt).map(c => fmt(mt[c], c)).join(" + ")}</span></div><div class="list">` +
      rs.map(r => `<div class="bill" data-id="${r.id}"><div class="th" data-ph="${r.photos[0] ?? ""}">${r.photos.length ? "" : "no<br>photo"}</div>
        <div class="mid"><div class="t">${esc(r.description)}</div><div class="s">${esc(r.receipt_no)} · ${dmy(r.date)}${r.trip_id && tripById(r.trip_id) ? ` · <span class="tag">${esc(tripById(r.trip_id).code)}</span>` : ""}</div><div class="s">${esc(r.head)}</div></div>
        <div class="amt">${fmt(r.amount_cents, r.currency)}</div></div>`).join("") + "</div>";
  }
  $("#bl").innerHTML = html;
  $("#bl").querySelectorAll(".bill").forEach(el => el.onclick = () => openBill(BILLS.find(b => b.id == el.dataset.id)));
  for (const th of $("#bl").querySelectorAll(".th[data-ph]")) if (th.dataset.ph) { const u = await thumb(+th.dataset.ph); if (u) th.outerHTML = `<img class="th" src="${u}">`; }
}

// ---------------------------------------------------------------- bill form
let FORM = null;
function dl(id, k) { return `<datalist id="${id}">${listOf(k).map(v => `<option value="${esc(v)}">`).join("")}</datalist>`; }
async function openBill(b) {
  const last = await kvGet("last", {}), country = b ? b.country : (last.country || P.home_country);
  FORM = {b, photos: b ? [...b.photos] : [], added: []};
  const auto = tripOn(b ? b.date : (last.date || today()));
  sheet(b ? `Bill ${b.receipt_no}` : `New bill · ${rno(nextSeq())}`, `
    <label>Bill photo</label><div class="row"><button class="b" id="eCam">📷 Take photo</button><button class="b" id="eLib">🖼 From photos</button></div>
    <input type="file" id="eCamF" accept="image/*" capture="environment" style="display:none"><input type="file" id="eLibF" accept="image/*" multiple style="display:none">
    <div class="pics" id="ePics"></div>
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
    <label>Trip</label><select id="eTrip"><option value="">No trip (HQ / local)</option>${TRIPS.map(t => `<option value="${t.id}">${esc(tripName(t))}</option>`).join("")}</select><div class="hint" id="eTripH"></div>
    <label>Remarks</label><textarea id="eRem">${esc(b ? b.remarks : "")}</textarea>
    <div class="err" id="eErr"></div>
    <button class="b p" id="eSave" style="width:100%;margin-top:14px">${b ? "Save changes" : "Save bill"}</button>
    ${b ? `<button class="b d" id="eDel" style="width:100%;margin-top:10px">${b.deleted ? "Restore bill" : "Delete bill"}</button>` : `<button class="b" id="eSaveNext" style="width:100%;margin-top:10px">Save and add next</button>`}`);
  $("#sheet")._dirty = false; $("#shBody").oninput = () => $("#sheet")._dirty = true;
  $("#eCur").value = b ? b.currency : (last.currency && last.country === country ? last.currency : COUNTRIES[country] || P.home_currency);
  $("#eHead").value = b ? b.head : "Food / Others";
  $("#eTrip").value = b ? (b.trip_id || "") : (auto ? auto.id : "");
  let tripTouched = !!b;
  const tripHint = () => { const t = tripById(+$("#eTrip").value), d = $("#eDate").value; $("#eTripH").textContent = t && (d < t.start || d > t.end) ? "⚠ bill date is outside this trip" : (!tripTouched && t ? "picked from the bill date" : ""); $("#eTripH").className = t && (d < t.start || d > t.end) ? "miss" : "hint"; };
  tripHint();
  $("#eDate").onchange = () => { if (!tripTouched) { const t = tripOn($("#eDate").value); $("#eTrip").value = t ? t.id : ""; } tripHint(); };
  $("#eTrip").onchange = () => { tripTouched = true; tripHint(); };
  const amtF = () => { const v = $("#eAmt").value.replace(/,/g, ".").trim(), n = Number(v); $("#eAmtF").textContent = v ? (n > 0 ? fmt(Math.round(n * 100), $("#eCur").value) : "⚠ not a valid amount") : ""; $("#eAmtF").className = v && !(n > 0) ? "miss" : "hint"; };
  $("#eAmt").oninput = amtF; $("#eCur").onchange = amtF; amtF();
  $("#eCountry").onchange = () => { $("#eCur").value = COUNTRIES[$("#eCountry").value] || $("#eCur").value; amtF(); };
  $("#eDesc").onchange = () => { const v = $("#eDesc").value.trim().toUpperCase(), c = LEARN.desc_cat[v]; if (c && !$("#eCat").value) $("#eCat").value = c; $("#eHead").value = DESC_HEAD[v] || LEARN.cat_head[$("#eCat").value.trim().toUpperCase()] || $("#eHead").value; };
  $("#eCat").onchange = () => { const h = DESC_HEAD[$("#eDesc").value.trim().toUpperCase()] || LEARN.cat_head[$("#eCat").value.trim().toUpperCase()]; if (h) $("#eHead").value = h; };   // same order as the PC
  $("#eCam").onclick = () => $("#eCamF").click(); $("#eLib").onclick = () => $("#eLibF").click();
  const addF = async files => { for (const f of files) { try { FORM.added.push(await toJpeg(f)); $("#sheet")._dirty = true; } catch (e) { toast(e.message, 1); } } pics(); };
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
  const neu = FORM.added.map((p, i) => `<div><img src="${URL.createObjectURL(p.blob)}"><button data-rn="${i}">×</button></div>`);
  $("#ePics").innerHTML = old.join("") + neu.join("");
  $("#ePics").querySelectorAll("[data-ro]").forEach(x => x.onclick = () => { FORM.photos = FORM.photos.filter(i => i != x.dataset.ro); pics(); });
  $("#ePics").querySelectorAll("[data-rn]").forEach(x => x.onclick = () => { FORM.added.splice(+x.dataset.rn, 1); pics(); });
}
async function saveBill(next) {
  const err = $("#eErr"); showErr(err);
  try {
    const cur = $("#eCur").value, d = decOf(cur), raw = $("#eAmt").value.replace(/\s/g, "").replace(",", ".");
    const o = {date: $("#eDate").value, description: $("#eDesc").value.trim().toUpperCase(), category: $("#eCat").value.trim().toUpperCase(), person: $("#ePer").value.trim().toUpperCase(),
      head: $("#eHead").value, country: $("#eCountry").value, currency: cur, payment: $("#ePay").value.trim().toUpperCase(), remarks: $("#eRem").value.trim(), trip_id: +$("#eTrip").value || null};
    if (!o.date) throw new Error("Please enter the date");
    if (!o.description) throw new Error("Please enter a description");
    if (!/^\d+(\.\d+)?$/.test(raw) || !(Number(raw) > 0)) throw new Error("Please enter a valid amount");
    if ((raw.split(".")[1] || "").length > d) throw new Error(`${cur} amounts have ${d} decimals`);
    o.amount_cents = Math.round(Number(raw) * 100);
    if (o.date > today() && !confirm("The date is in the future. Save anyway?")) return;
    if (FORM.photos.length + FORM.added.length === 0 && !confirm("No bill photo attached. Save without photo?")) return;
    const dup = BILLS.find(x => !x.deleted && x.date === o.date && x.amount_cents === o.amount_cents && x.currency === cur && (!FORM.b || x.id !== FORM.b.id));
    if (dup && !confirm(`Possible duplicate: ${dup.receipt_no} on ${dmy(dup.date)} is also ${fmt(o.amount_cents, cur)} (${dup.description}).\nSave anyway?`)) return;
    $("#eSave").disabled = true;
    const ids = [...FORM.photos]; for (const p of FORM.added) ids.push(await put("photos", p));
    let b;
    if (FORM.b) b = Object.assign(FORM.b, o, {photos: ids, updated: nowIso()});
    else { const seq = nextSeq(); b = {...o, seq, receipt_no: rno(seq), photos: ids, deleted: 0, created: nowIso(), updated: nowIso()}; P.id_next = seq + 1; await kvSet("profile", P); }
    b.id = await put("bills", b);
    // learn + remember like the PC app
    if (o.category) { LEARN.desc_cat[o.description] = o.category; LEARN.cat_head[o.category] = o.head; await kvSet("learn", LEARN); }
    for (const [k, v] of [["description", o.description], ["category", o.category], ["person", o.person], ["payment", o.payment]]) if (v && !listOf(k).includes(v)) (LISTS[k] = LISTS[k] || []).push(v);
    await kvSet("lists", LISTS); await kvSet("last", {date: o.date, country: o.country, currency: cur, person: o.person, payment: o.payment});
    await loadAll(); toast(`${b.receipt_no} saved – ${fmt(b.amount_cents, cur)}`); $("#sheet")._dirty = false;
    if (next) openBill(null); else { closeSheet(); render(); }
  } catch (e) { showErr(err, e); $("#eSave").disabled = false; }
}

// ---------------------------------------------------------------- trips
function renderTrips() {
  const act = BILLS.filter(b => !b.deleted);
  $("#main").innerHTML = `<button class="b p" id="tNew" style="width:100%;margin-bottom:10px">＋ New trip</button>` + (TRIPS.length ? [...TRIPS].reverse().map(t => {
    const rs = act.filter(b => b.trip_id === t.id), tt = totals(rs), days = Math.round((Date.parse(t.end) - Date.parse(t.start)) / 864e5) + 1;
    return `<div class="card" data-t="${t.id}"><div style="display:flex;justify-content:space-between"><b>${esc(t.site)}</b><span class="tag">${esc(t.code)}</span></div>
      <div class="s">${dmy(t.start)} – ${dmy(t.end)} · ${days} days · ${rs.length} bills${t.purpose ? " · " + esc(t.purpose) : ""}</div>
      <div style="font-weight:700;margin-top:4px">${curOrder(tt).map(c => `${fmt(tt[c], c)} <span class="hint">(${fmt(Math.round(tt[c] / days), c)}/day)</span>`).join("<br>") || "–"}</div></div>`;
  }).join("") : '<div class="empty">No trips yet. A trip = HQ → site and back; bills on those days join it automatically.</div>');
  $("#tNew").onclick = () => openTrip(null);
  $("#main").querySelectorAll("[data-t]").forEach(c => c.onclick = () => openTrip(tripById(+c.dataset.t)));
}
function openTrip(t) {
  sheet(t ? `Trip ${t.code}` : "New trip", `<label>Site / destination *</label><input id="tSite" list="dlSite" autocapitalize="characters" value="${esc(t ? t.site : "")}">${dl("dlSite", "site")}
    <div class="row"><div><label>From *</label><input type="date" id="tStart" value="${t ? t.start : today()}"></div><div><label>To *</label><input type="date" id="tEnd" value="${t ? t.end : today()}"></div></div>
    <label>Purpose</label><input id="tPur" value="${esc(t ? t.purpose : "")}"><div class="err" id="tErr"></div>
    <button class="b p" id="tSave" style="width:100%;margin-top:14px">Save trip</button>${t ? '<button class="b d" id="tDel" style="width:100%;margin-top:10px">Delete trip</button>' : ""}`);
  $("#tStart").onchange = () => { if ($("#tEnd").value < $("#tStart").value) $("#tEnd").value = $("#tStart").value; };
  $("#tSave").onclick = async () => {
    try {
      const site = $("#tSite").value.trim().toUpperCase(), s = $("#tStart").value, e = $("#tEnd").value;
      if (!site) throw new Error("Site / destination is missing"); if (!s || !e) throw new Error("Trip start and end dates are needed"); if (e < s) throw new Error("Trip end date is before the start date");
      const ov = TRIPS.find(x => x.start <= e && x.end >= s && (!t || x.id !== t.id));
      if (ov) throw new Error(`Dates overlap with trip ${ov.code} (${dmy(ov.start)} to ${dmy(ov.end)}) – one day can belong to one trip only`);
      let code = t && t.start.slice(0, 7) === s.slice(0, 7) ? t.code : null;
      if (!code) { const pre = `T-${s.slice(2, 4)}${s.slice(5, 7)}-`, used = await kvGet("tripcodes", []); const ns = [...used, ...TRIPS.map(x => x.code)].filter(c => c.startsWith(pre)).map(c => +c.slice(pre.length)); code = pre + (Math.max(0, ...ns) + 1); await kvSet("tripcodes", [...used, code]); }
      const tr = Object.assign(t || {}, {site, start: s, end: e, purpose: $("#tPur").value.trim(), code}); tr.id = await put("trips", tr);
      let moved = 0, added = 0;
      for (const b of BILLS) {
        if (b.trip_id === tr.id && (b.date < s || b.date > e)) { const o = TRIPS.find(x => x.id !== tr.id && x.start <= b.date && x.end >= b.date); b.trip_id = o ? o.id : null; await put("bills", b); moved++; }
        else if (!b.trip_id && !b.deleted && b.date >= s && b.date <= e) { b.trip_id = tr.id; await put("bills", b); added++; }
      }
      if (!listOf("site").includes(site)) { (LISTS.site = LISTS.site || []).push(site); await kvSet("lists", LISTS); }
      await loadAll(); closeSheet(); render(); toast(`Trip ${code} saved${added ? ` – ${added} bill(s) added` : ""}${moved ? ` – ${moved} bill(s) outside the dates removed` : ""}`);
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
function renderAna() {
  const act = BILLS.filter(b => !b.deleted), t = totals(act), curs = curOrder(t);
  if (!curs.length) { $("#main").innerHTML = '<div class="empty">No bills yet.</div>'; return; }
  if (!curs.includes(ACUR)) ACUR = curs[0];
  const rs = act.filter(b => b.currency === ACUR), sum = (key) => { const o = {}; rs.forEach(r => { const k = key(r); o[k] = (o[k] || 0) + r.amount_cents; }); return o; };
  const onT = rs.filter(r => r.trip_id), nT = new Set(onT.map(r => r.trip_id)).size, tripSum = onT.reduce((a, r) => a + r.amount_cents, 0);
  $("#main").innerHTML = `${curs.length > 1 ? `<div class="seg">${curs.map(c => `<button data-c="${c}" class="${c === ACUR ? "on" : ""}">${c}</button>`).join("")}</div>` : ""}
    <div class="cards"><div class="card"><div class="k">Total ${ACUR}</div><div class="v" style="font-size:18px">${fmt(t[ACUR], ACUR)}</div><div class="s">${rs.length} bills</div></div>
      <div class="card"><div class="k">Per trip (avg)</div><div class="v" style="font-size:18px">${nT ? fmt(Math.round(tripSum / nT), ACUR) : "–"}</div><div class="s">${nT} trip(s) · HQ/local ${fmt(t[ACUR] - tripSum, ACUR)}</div></div></div>
    <div class="card"><b>By expense column</b>${hbars(sum(r => r.head), ACUR)}</div>
    <div class="card"><b>By trip</b>${hbars(sum(r => r.trip_id && tripById(r.trip_id) ? `${tripById(r.trip_id).code} ${tripById(r.trip_id).site}` : "HQ / local"), ACUR)}</div>
    <div class="card"><b>By month</b>${hbars(sum(r => mName(r.date.slice(0, 7))), ACUR)}</div>
    <div class="card"><b>By identifier</b>${hbars(sum(r => r.category || "–"), ACUR)}</div>
    <div class="card"><b>Biggest bills</b>${[...rs].sort((a, b) => b.amount_cents - a.amount_cents).slice(0, 5).map(r => `<div class="hb"><span class="l">${esc(r.receipt_no)} ${esc(r.description)}</span><span class="n" style="width:auto;margin-left:auto">${fmt(r.amount_cents, ACUR)}</span></div>`).join("")}</div>`;
  $("#main").querySelectorAll("[data-c]").forEach(b => b.onclick = () => { ACUR = b.dataset.c; renderAna(); });
}

// ---------------------------------------------------------------- export (company PDF, made on the phone)
async function renderExport() {
  const act = BILLS.filter(b => !b.deleted), m = today().slice(0, 7), le = await kvGet("lastexp", null);
  const f = act.length ? act[0].date : today(), to = act.length ? act[act.length - 1].date : today();
  $("#main").innerHTML = `<div class="card"><b>Expense report (PDF)</b><div class="hint">Same company format as the PC: all 14 columns, totals, signature, trip-wise summary and every bill photo. On the PC: Bills → 📲 Import from phone adds these bills with their photos (importing the same bills again never makes duplicates).</div>
    ${le ? `<div class="s" id="xLast" style="margin-top:6px">Last PDF: ${dmy(le.from)} – ${dmy(le.to)} · ${le.bills} bills · made ${dmy(le.at.slice(0, 10))} ${le.at.slice(11, 16)}</div>` : ""}
    <label>Bills of</label><select id="xTrip"><option value="">All bills in the dates</option><option value="none">Only bills without trip</option>${TRIPS.map(t => `<option value="${t.id}">Trip ${esc(tripName(t))}</option>`).join("")}</select>
    <div class="row"><div><label>From</label><input type="date" id="xFrom" value="${m}-01"></div><div><label>To</label><input type="date" id="xTo" value="${today()}"></div></div>
    <div class="row" style="margin-top:6px"><button class="b sm" data-r="m">This month</button><button class="b sm" data-r="l">Last month</button><button class="b sm" data-r="a">All</button></div>
    <label>Purpose</label><input id="xPur" value="${esc(P.purpose || "")}">
    <label>Date of submission</label><input type="date" id="xSub" value="${today()}">
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="xTP" checked> Add trip-wise summary page</label>
    <div id="xPrev" class="card" style="margin-top:10px;background:#f8f9fc"></div><div id="xRates"></div><div class="err" id="xErr"></div>
    <button class="b p" id="xGo" style="width:100%;margin-top:12px">📤 Create PDF and share</button></div>`;
  const prev = () => {
    const rows = exportRows(), t = totals(rows), foreign = Object.keys(t).filter(c => c !== P.home_currency), typed = {};
    document.querySelectorAll("[data-rate]").forEach(i => typed[i.dataset.rate] = i.value);
    $("#xPrev").innerHTML = `<b>${rows.length} bills</b>${curOrder(t).map(c => ` · ${fmt(t[c], c)}`).join("")}${rows.filter(r => !r.photos.length).length ? `<div class="miss">⚠ ${rows.filter(r => !r.photos.length).map(r => r.receipt_no).join(", ")} without photo</div>` : ""}`;
    $("#xRates").innerHTML = foreign.length ? `<label>Optional: exchange rate to ${P.home_currency} (fill all for a converted total)</label>` + foreign.map(c => `<div class="row" style="align-items:center"><span style="flex:0 0 70px">1 ${c} =</span><input data-rate="${c}" inputmode="decimal" value="${esc(typed[c] || "")}"><span style="flex:0 0 40px">${P.home_currency}</span></div>`).join("") : "";
  };
  $("#xTrip").onchange = () => { const t = tripById(+$("#xTrip").value); if (t) { $("#xFrom").value = t.start; $("#xTo").value = t.end; $("#xPur").value = `${t.site}${t.purpose ? " – " + t.purpose : ""} (${t.code})`; } prev(); };
  ["#xFrom", "#xTo"].forEach(s => $(s).onchange = prev);
  $("#main").querySelectorAll("[data-r]").forEach(b => b.onclick = () => { const d = new Date(), y = d.getFullYear(), mo = d.getMonth(), iso = x => { x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
    if (b.dataset.r === "m") { $("#xFrom").value = iso(new Date(y, mo, 1)); $("#xTo").value = iso(new Date(y, mo + 1, 0)); }
    if (b.dataset.r === "l") { $("#xFrom").value = iso(new Date(y, mo - 1, 1)); $("#xTo").value = iso(new Date(y, mo, 0)); }
    if (b.dataset.r === "a") { $("#xFrom").value = f; $("#xTo").value = to; } prev(); });
  prev();
  $("#xGo").onclick = () => doExport().catch(e => { showErr($("#xErr"), e); $("#xGo").disabled = false; $("#xGo").textContent = "📤 Create PDF and share"; });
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
async function doExport() {
  showErr($("#xErr"));
  const f = $("#xFrom").value, to = $("#xTo").value; if (f && to && f > to) throw new Error("From date is after To date");
  const rows = exportRows(); if (!rows.length) throw new Error("No bills in this date range");
  const rates = {}; let bad = false; document.querySelectorAll("[data-rate]").forEach(i => { const v = i.value.replace(",", ".").trim(); if (v) { if (!(Number(v) > 0)) bad = true; rates[i.dataset.rate] = v; } });
  if (bad) throw new Error("An exchange rate is not a valid number");
  const need = document.querySelectorAll("[data-rate]").length; if (Object.keys(rates).length && Object.keys(rates).length < need) throw new Error("Fill every exchange rate, or leave all empty");
  $("#xGo").disabled = true; $("#xGo").textContent = "Creating PDF…";
  const home = P.home_currency, curs = [...new Set(rows.map(r => r.currency))].sort((a, b) => (a !== home) - (b !== home) || a.localeCompare(b));
  const conv = Object.keys(rates).length > 0 && curs.every(c => c === home || rates[c]) && curs.some(c => c !== home);
  const R = {p: P, HEADS, home, rates, curs, conv, from: f || rows[0].date, to: to || rows[rows.length - 1].date, purpose: $("#xPur").value, subdate: $("#xSub").value || today()};
  R.rows = [];
  for (const r of rows) {
    const t = tripById(r.trip_id), photos = [];
    for (const id of r.photos) { const ph = await getK("photos", id); if (ph) photos.push({bytes: new Uint8Array(await ph.blob.arrayBuffer()), w: ph.w, h: ph.h}); }
    R.rows.push({...r, trip_code: t ? t.code : null, trip_site: t ? t.site : null, trip_start: t ? t.start : null, trip_end: t ? t.end : null, photos,
                 conv_cents: conv ? (r.currency === home ? r.amount_cents : convCents(r.amount_cents, rates[r.currency])) : null});
  }
  const groups = {}; R.rows.forEach(r => { const k = r.trip_id || 0; (groups[k] = groups[k] || {code: r.trip_code || "No trip", site: r.trip_site || "HQ / local (no trip)", start: r.trip_start, end: r.trip_end, rows: []}).rows.push(r); });
  R.trips = Object.values(groups).sort((a, b) => (a.start === null) - (b.start === null) || (a.start || "").localeCompare(b.start || "") || a.code.localeCompare(b.code));
  R.trip_page = $("#xTP").checked && R.rows.some(r => r.trip_id);
  // v2 adds what the PC needs to import the bills as its own: permanent ids, trip, remarks, and which PDF images are each bill's photos
  R.payload = {app: "Alpex", version: 2, employee: P.name, from: R.from, to: R.to, source: "Alpex mobile",
    profile: {id_prefix: P.id_prefix, id_sep: P.id_sep, id_digits: P.id_digits, home_currency: home},
    bills: R.rows.map(r => { const t = tripById(r.trip_id); return {uid: r.uid, seq: r.seq, receipt: r.receipt_no, date: r.date, description: r.description, identifier: r.category || "", person: r.person || "",
      head: r.head, currency: r.currency, amount_cents: r.amount_cents, trip: r.trip_code || "", country: r.country || "", payment: r.payment || "", remarks: r.remarks || "",
      trip_info: t ? {uid: t.uid, code: t.code, site: t.site, start: t.start, end: t.end, purpose: t.purpose || ""} : null, photos: []}; }),
    deleted: BILLS.filter(b => b.deleted).map(b => b.uid)};
  R.logo = await imgBytes("logo.jpg", 1000); R.sig = P.signature ? await imgBytes(P.signature, 600) : null;
  const pdf = await buildReport(R);
  await kvSet("lastexp", {from: R.from, to: R.to, bills: R.rows.length, at: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19)});   // local time for display
  P.purpose = R.purpose; await kvSet("profile", P);
  const tsel = $("#xTrip").value && $("#xTrip").value !== "none" ? tripById(+$("#xTrip").value).code + "_" : "";
  const name = `Expenses_${P.name.replace(/[^A-Za-z0-9]+/g, "_")}_${tsel}${R.from}_to_${R.to}.pdf`;
  const file = new File([pdf], name, {type: "application/pdf"});
  $("#xGo").disabled = false; $("#xGo").textContent = "📤 Create PDF and share";
  window.LAST_PDF = {name, bytes: pdf};
  if (navigator.canShare && navigator.canShare({files: [file]})) { try { await navigator.share({files: [file], title: name}); return; } catch (e) { if (e.name === "AbortError") return; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast(`${name} created`);
}

// ---------------------------------------------------------------- settings, backup / restore
async function renderSet() {
  const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  const standalone = window.navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  $("#main").innerHTML = `<div class="card"><b>My details</b><div class="s">${esc(P.title)} ${esc(P.name)} · ${esc(P.position)}<br>${esc(P.email)} · numbers ${esc(rno(nextSeq()))} next</div><button class="b sm" id="sEdit" style="margin-top:8px">Edit details &amp; signature</button></div>
    <div class="card"><b>Keep your data safe</b><div class="hint">Everything is stored only on this phone. ${standalone ? "" : "<b class='miss'>Add Alpex to the Home Screen</b> (Share ⬆ → Add to Home Screen) – iPhone can clear website data that is not on the Home Screen. "}Save a backup now and then (e.g. to OneDrive).</div>
      <div class="s" style="margin:6px 0">${BILLS.length} bills · ${TRIPS.length} trips${est ? ` · ${(est.usage / 1048576).toFixed(1)} MB used` : ""} · ${persisted ? "✔ storage protected" : "storage not protected yet"}</div>
      <div class="row"><button class="b" id="sBak">💾 Save backup</button><button class="b" id="sRes">♻ Restore backup</button></div><input type="file" id="sResF" accept=".json,application/json" style="display:none">
      <div class="hint" id="sMsg"></div></div>
    <div class="card"><b>About</b><div class="hint">Alpex mobile – runs on the phone, works without internet. Bill numbers ${esc(P.id_prefix)}${esc(P.id_sep)}… continue from ${esc(rno(nextSeq()))}. If you also use Alpex on the PC, give the phone its own number range (e.g. start at 500) so numbers never repeat.</div></div>`;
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
  $("#sMsg").textContent = "Preparing backup…";
  const photos = []; for (const p of await getAll("photos")) photos.push({id: p.id, w: p.w, h: p.h, data: await b64(p.blob)});
  const kv = {}; for (const k of ["profile", "lists", "learn", "last", "tripcodes"]) kv[k] = await kvGet(k, null);
  const data = JSON.stringify({app: "Alpex-mobile-backup", version: 1, saved: nowIso(), kv, bills: BILLS, trips: TRIPS, photos});
  const name = `Alpex_backup_${today()}.json`, file = new File([data], name, {type: "application/json"});
  $("#sMsg").textContent = `${BILLS.length} bills, ${photos.length} photos – ${(data.length / 1048576).toFixed(1)} MB`;
  if (navigator.canShare && navigator.canShare({files: [file]})) { try { await navigator.share({files: [file], title: name}); return; } catch (e) { if (e.name === "AbortError") return; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name; a.click();
}
async function restore(f) {
  const d = JSON.parse(await f.text());
  if (d.app !== "Alpex-mobile-backup") throw new Error("This is not an Alpex backup file");
  if (!confirm(`Restore backup of ${d.saved.slice(0, 10)} (${d.bills.length} bills, ${d.photos.length} photos)?\nThe data now on this phone is REPLACED.`)) return;
  for (const st of ["bills", "trips", "photos", "kv"]) await tx(st, "readwrite", s => s.clear());
  for (const p of d.photos) { const blob = await (await fetch(p.data)).blob(); await put("photos", {id: p.id, w: p.w, h: p.h, blob}); }
  for (const b of d.bills) await put("bills", b); for (const t of d.trips) await put("trips", t);
  for (const [k, v] of Object.entries(d.kv)) if (v !== null) await kvSet(k, v);
  await loadAll(); start(); toast(`Restored ${d.bills.length} bills`);
}

// ---------------------------------------------------------------- boot
(async () => {
  try { await openDB(); await loadAll(); } catch (e) { $("#main").innerHTML = `<div class="card miss">Storage is not available: ${esc(e.message)}. Turn off Private Browsing.</div>`; return; }
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});
  P ? start() : register();
})();
