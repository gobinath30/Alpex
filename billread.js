// Alpex mobile – read a bill on the phone (nothing leaves the phone): PDF text layer (pdf.js), else text recognition (Tesseract.js).
// detectFields() is a line-by-line copy of the PC's detect_fields (alpex.py) so phone and PC read the same bill the same way.
"use strict";
const RD_DIR = new URL("reader/", location.href).href;

// ---------------------------------------------------------------- engines (loaded on first use, then kept on the phone)
const loadScript = src => new Promise((ok, bad) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => bad(new Error("reader not available offline yet – open Alpex once with internet")); document.head.appendChild(s); });
let OCR_W = null, PDFJS = null;
const limit = (p, s, what) => Promise.race([p, new Promise((_, bad) => setTimeout(() => bad(new Error(what)), s * 1000))]);   // never "reading…" forever
const simdOK = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch (e) { return false; } };
const coreFile = simd => simd ? "tesseract-core-simd-lstm.wasm.js" : "tesseract-core-lstm.wasm.js";
// the Android app build unpacks eng.traineddata.gz to eng.traineddata
const langFile = () => window.AlpexAndroid ? "eng.traineddata" : "eng.traineddata.gz";
const getBytes = async f => { const r = await fetch(RD_DIR + f).catch(() => null); if (!r || !r.ok) throw new Error("reader not available offline yet – open Alpex once with internet"); return r.blob(); };
const kv = (mode, fn) => new Promise((ok, bad) => {   // Tesseract's own store ("keyval-store"/"keyval"), which its worker reads without network
  const q = indexedDB.open("keyval-store"); q.onupgradeneeded = () => q.result.createObjectStore("keyval");
  q.onerror = () => bad(q.error); q.onsuccess = () => { const t = q.result.transaction("keyval", mode), r = fn(t.objectStore("keyval")); t.oncomplete = () => ok(r.result); t.onerror = () => bad(t.error); };
});
async function ocrWorker() {
  if (!OCR_W) OCR_W = (async () => {
    if (!window.Tesseract) await loadScript(RD_DIR + "tesseract.min.js");
    const opt = {workerPath: RD_DIR + "worker.min.js", workerBlobURL: false};
    if (!window.AlpexAndroid) return limit(Tesseract.createWorker("eng", 1, {...opt, corePath: RD_DIR, langPath: RD_DIR, gzip: true, cacheMethod: "none"}), 120, "the bill reader could not start");
    // Android app: an Android WebView may not serve the app's files to a worker -> the page loads them and hands them over:
    // the language goes into Tesseract's store first, the engine code as a blob URL (it must end in "js" to be used as it is)
    const key = "./eng.traineddata";
    if (!(await kv("readonly", s => s.get(key)))) { const d = new Uint8Array(await (await getBytes(langFile())).arrayBuffer()); await kv("readwrite", s => s.put(d, key)); }
    let err;
    for (const simd of simdOK() ? [true, false] : [false]) {
      const core = URL.createObjectURL(await getBytes(coreFile(simd))) + "#core.js";
      try { return await limit(Tesseract.createWorker("eng", 1, {...opt, corePath: core, langPath: RD_DIR, gzip: false, cacheMethod: "readOnly"}), 120, "the bill reader could not start"); }
      catch (e) { err = e; }
    }
    throw err;
  })().catch(e => { OCR_W = null; throw e instanceof Error ? e : new Error(String(e)); });
  return OCR_W;
}
async function pdfjs() {
  if (!PDFJS) PDFJS = (async () => {
    if (!window.pdfjsLib) await loadScript(RD_DIR + "pdf.min.js");
    pdfjsLib.GlobalWorkerOptions.workerSrc = RD_DIR + "pdf.worker.min.js"; return pdfjsLib;
  })().catch(e => { PDFJS = null; throw e; });
  return PDFJS;
}
// fetch the reader files once in the background, so bills can be read later without internet (the service worker keeps them)
function readerWarm() {
  if (!navigator.onLine || !("serviceWorker" in navigator)) return;
  if (window.AlpexAndroid) return;   // Android app: the reader is inside the app already
  const files = ["tesseract.min.js", "worker.min.js", coreFile(simdOK()), langFile(), "pdf.min.js", "pdf.worker.min.js"];
  setTimeout(async () => { for (const f of files) { try { await fetch(RD_DIR + f); } catch (e) { return; } } }, 8000);
}

// ---------------------------------------------------------------- text of a bill
const toCanvas = async (blob, max) => {   // picture (also HEIC on iPhone) -> canvas, long side max px
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("picture cannot be read")); i.src = url; });
    const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); return c;
  } finally { URL.revokeObjectURL(url); }
};
// page mode 6 (one block of text) reads receipts best (tested on 40 real bills: 21 right vs 17 with the default mode 3).
// Whole-number total (no cents) -> also try mode 3 and keep it when it finds an amount with cents (+2 of 40). One bill at a time.
let OCR_Q = Promise.resolve();
const ocrCanvas = c => (OCR_Q = OCR_Q.catch(() => {}).then(async () => {
  const w = await ocrWorker(), run = async psm => {
    await w.setParameters({tessedit_pageseg_mode: psm});
    try { return (await limit(w.recognize(c), 90, "reading took too long")).data.text || ""; }
    catch (e) { OCR_W = null; w.terminate().catch(() => {}); throw e; }   // a stuck reader is replaced for the next bill
  };
  const t1 = await run("6"), a1 = detectFields(t1).amount;
  if (a1 && !a1.includes(".")) { const t2 = await run("3"); if (detectFields(t2).amount.includes(".")) return t2; }
  return t1;
}));
async function billText(p) {   // p = prepared photo/PDF ({kind, blob, src}); "" when nothing readable; throws only when the reader is not on the phone yet
  try {
    if (p.kind === "pdf") {
      const lib = await pdfjs(), doc = await lib.getDocument({data: new Uint8Array(await p.blob.arrayBuffer()), isEvalSupported: false}).promise;
      let txt = "";
      for (let n = 1; n <= Math.min(5, doc.numPages); n++) {   // one text line per printed row (label + its amount column)
        const items = (await (await doc.getPage(n)).getTextContent()).items.filter(i => i.str && i.str.trim()), rows = [];
        for (const it of items) {
          const y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 8;
          const r = rows.find(r => Math.abs(r.y - y) < Math.max(h, r.h) * 0.5);
          if (r) r.parts.push([it.transform[4], it.str]); else rows.push({y, h, parts: [[it.transform[4], it.str]]});
        }
        rows.sort((a, b) => b.y - a.y);
        txt += rows.map(r => r.parts.sort((a, b) => a[0] - b[0]).map(x => x[1].trim()).join("  ")).join("\n") + "\n";
      }
      if (txt.replace(/\s/g, "").length >= 15) return txt;
      let o = "";   // scanned PDF: recognise the first 2 pages as pictures
      for (let n = 1; n <= Math.min(2, doc.numPages); n++) {
        const pg = await doc.getPage(n), v1 = pg.getViewport({scale: 1}), vp = pg.getViewport({scale: Math.min(3, 2200 / Math.max(v1.width, v1.height))});
        const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        await pg.render({canvasContext: g, viewport: vp}).promise; o += await ocrCanvas(c) + "\n";
      }
      return o;
    }
    return await ocrCanvas(await toCanvas(p.src || p.blob, 2400));   // the original picture reads better than the stored 1600 px copy
  } catch (e) { console.warn("bill reader:", e); if (/reader not available|could not start|took too long/.test(e.message)) throw e; return ""; }
}

// ---------------------------------------------------------------- fields from the text (copy of alpex.py detect_fields)
function normAmount(s) {   // = alpex.py norm_amount; null = not a number
  s = String(s ?? "").replace(/[\s'’]/g, "");
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, "").replace(/,/g, ".") : s.replace(/,/g, "");
  else if (lc >= 0) s = /^\d{1,3}(,\d{2,3})*,\d{3}$/.test(s) ? s.replace(/,/g, "") : ((s.match(/,/g) || []).length === 1 ? s.replace(",", ".") : s);
  else if ((s.match(/\./g) || []).length > 1 && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return s.replace(/^0+(?=\d)/, "");
}
const AMT_RE = /(^|[^\d.,])(\d{1,3}(?:[,.' ]\d{2,3})+(?:[.,]\d{1,2})?|\d+[.,]\d{1,2}|\d+)(?![\d%])/g;   // (^|…) = the PC's look-behind (older iPhones lack it)
const RD_KEYS = [[7, /importo\s*pa[gc]at|amount\s*paid|total\s*paid|bezahlt/],
  [6, /grand\s*total|gesamt\s*betrag|totale\s*comp|tot\s*al\s*e\s*comp|net\s*payable|amount\s*payable|total\s*payable|to\s*pay\b|zu\s*zahlen/],
  [5, /total\s*amount|net\s*amount|bill\s*amount|invoice\s*total|total\s*due|amount\s*due|summe|totale|importo|betrag|total\s*(?:inr|eur|rs)/],
  [4, /\btota[l1i]\w*/], [2, /\bamount\b|\bamt\b|\bnet\b/]];
const NOT_TOTAL = /sub\s*-?\s*total|tax|gst|vat|mwst|iva|cgst|sgst|qty|quantity|items|discount|saving|round|tip|change|cash\s*tend|balance/;
const isFrac = a => /\.\d*[1-9]/.test(a.s);
const maxA = ns => ns.reduce((m, a) => (a.v > m.v ? a : m));
function wordsToNum(s) {
  const W = {}; "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ").forEach((w, i) => W[w] = i);
  "twenty thirty forty fifty sixty seventy eighty ninety".split(" ").forEach((w, i) => W[w] = 20 + i * 10);
  const BIG = {thousand: 1000, lakh: 100000, lakhs: 100000, lac: 100000, crore: 10000000, crores: 10000000, million: 1000000};
  let tot = 0, cur = 0, seen = false;
  for (const w of s.toLowerCase().trim().split(/[\s-]+/)) {
    if (w === "and" || !w) continue;
    if (w in W) { cur += W[w]; seen = true; } else if (w === "hundred") { cur = (cur || 1) * 100; seen = true; }
    else if (w in BIG) { tot += (cur || 1) * BIG[w]; cur = 0; seen = true; } else return null;
  }
  return seen && tot + cur > 0 ? {s: String(tot + cur), v: tot + cur} : null;
}
function detectFields(txt) {
  txt = txt.replace(/(\d) ?([,.]) ?(\d{2})(?!\d)/g, "$1$2$3");   // OCR "10, 10" -> 10,10
  const lines = txt.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).filter(l => l.trim()).map(l => l.replace(/\d{1,2}:\d{2}(:\d{2})?/g, " ").trim());   // times are never amounts
  const nums0 = l => { const out = []; let m; AMT_RE.lastIndex = 0;
    while ((m = AMT_RE.exec(l))) { const raw = m[2], s = normAmount(raw.replace(/ /g, "")); AMT_RE.lastIndex = m.index + m[0].length;
      if (s === null) continue; const v = +s;
      if (v > 0 && v < 10000000 && !(raw.length === 4 && /^\d+$/.test(raw) && +raw > 1990 && +raw < 2100)) out.push({s, v}); }
    return out; };
  const nums = l => { const a = nums0(l), d = a.filter(x => isFrac(x) || /\d[.,]00\b/.test(l)); return d.length ? d : a; };
  let best = 0, amt = null;
  lines.forEach((l, i) => {
    const low = l.toLowerCase(), k = RD_KEYS.find(([, re]) => re.test(low)), sc = k ? k[0] : 0;
    if (!sc || (sc < 6 && NOT_TOTAL.test(low))) return;
    let ns = nums(l.replace(/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/g, " "));
    if (!ns.length) ns = i + 1 < lines.length && /^[^\w]*[\d.,' ]+\s*(eur|inr|rs|€|₹)?[^\w]*$/i.test(lines[i + 1]) ? nums(lines[i + 1]) : [];
    if (ns.length && (sc > best || (sc === best && maxA(ns).v > amt.v))) { best = sc; amt = maxA(ns); }
  });
  if (!amt) { const m = txt.match(/rupees\s+([a-z\s-]+?)\s+only/i); if (m) amt = wordsToNum(m[1]); }   // "Rupees One Thousand Five Hundred Only"
  if (!amt) { const d = lines.flatMap(nums).filter(isFrac); amt = d.length ? maxA(d) : null; }
  if (!amt) {   // no total line, whole-number prices: sum the last number of each item row under an "Amount" header
    const hdr = lines.findIndex(l => /\bamount\b|\bamt\b/i.test(l));
    if (hdr >= 0) {
      const items = lines.slice(hdr + 1).map(nums0).filter(n => n.length >= 2 && n[n.length - 1].v < 100000).map(n => n[n.length - 1]);
      if (items.length) { const dec = Math.max(...items.map(x => (x.s.split(".")[1] || "").length)), c = items.reduce((t, x) => t + Math.round(x.v * 10 ** dec), 0);
        amt = {s: dec ? (c / 10 ** dec).toFixed(dec) : String(c), v: c / 10 ** dec}; }
    }
  }
  const mon = "jan feb mar apr may jun jul aug sep oct nov dec".split(" "), now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const ok = (y, mo, d) => {
    if (!(mo >= 1)) return null; y = y < 100 ? y + 2000 : y; const x = new Date(Date.UTC(y, mo - 1, d));
    if (x.getUTCFullYear() !== y || x.getUTCMonth() !== mo - 1 || x.getUTCDate() !== d) return null;
    const iso = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return iso >= "2015-01-01" && iso <= todayIso ? iso : null;
  };
  let date = null, m;   // month written in letters is unambiguous -> first; then ISO; then numeric day/month/year
  const R1 = /\b([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})\b|\b(\d{1,2})(?:st|nd|rd|th)?[ -]([A-Za-z]{3})[a-z]*[ -,]*'?(\d{2,4})\b/g;
  while (!date && (m = R1.exec(txt))) date = m[1] ? ok(+m[3], mon.indexOf(m[1].toLowerCase()) + 1, +m[2]) : ok(+m[6], mon.indexOf(m[5].toLowerCase()) + 1, +m[4]);
  const R2 = /(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/g;
  while (!date && (m = R2.exec(txt))) date = m[1] ? ok(+m[1], +m[2], +m[3]) : ok(+m[6], +m[5], +m[4]);
  let cur = null;   // currency: symbol/code first, else country hints (text recognition often reads ₹ as "e"/"z"/"?")
  if (/€|\bEURO?\b/i.test(txt)) cur = "EUR";
  else if (/₹|\bINR\b|\bRs\.?\s?\d|\bRupees?\b/i.test(txt)) cur = "INR";
  else if (/\b(GSTIN|GST ?NO|CGST|SGST|IGST|UPI|PAYTM|PHONEPE|IRCTC|FASTAG)\b|\bIndia\b|\b\d{6}\b.*\b(Maharashtra|Karnataka|Telangana|Tamil|Delhi|Haryana|Gujarat|Kerala|Rajasthan|Gurgaon|Gurugram|Pune|Mumbai|Bengaluru|Bangalore|Hyderabad|Chennai)\b/i.test(txt)) cur = "INR";
  else if (/\b(P\.? ?IVA|IVA|MwSt|USt|TVA|scontrino|ricevuta|Italia)\b/i.test(txt)) cur = "EUR";
  return {amount: amt ? amt.s : "", date, currency: cur};
}

// keyword in the bill -> description + identifier (same table as the PC; only used if both are in your lists)
const BX_KW = [
  ["EXTRA LUGGAGE", "TRAVEL", /excess baggage|extra (luggage|baggage)|bagaglio/], ["FLIGHT", "TRAVEL", /flight|airline|air ?india|indigo|vistara|akasa|spicejet|ryanair|lufthansa|easyjet|ita airways|boarding|\bpnr\b/],
  ["TRAIN", "TRAVEL", /train|irctc|railway|trenitalia|italo|bahn|\bsncf\b/], ["BUS", "TRAVEL", /\bbus\b|redbus|flixbus|autobus|metro/],
  ["TAXI", "TRAVEL", /taxi|uber|\bola\b|rapido|\bcab\b|free ?now|bolt\b/], ["TOLL", "TRAVEL", /\btoll|fastag|autostrad|pedaggio|maut/],
  ["PARKING", "TRAVEL", /parking|parcheggio|parkhaus/], ["FUEL", "FUEL", /petrol|diesel|\bfuel|benzina|carburant|indian oil|bharat petroleum|hpcl|\bshell\b|\beni\b|\besso\b|\bq8\b/],
  ["TAX AT HOTEL", "ACCOMMODATION", /city tax|tassa di soggiorno|tourist tax|kurtaxe/], ["HOTEL", "ACCOMMODATION", /hotel|albergo|\broom\b|camera|booking\.com|airbnb|lodg|check.?in/],
  ["SIMCARD EXPENSE", "COMMUNICATION", /sim ?card|recharge|airtel|\bjio\b|vodafone|\btim\b|wind ?tre|iliad/],
  ["COOKING THINGS", "GROCERIES", /grocer|supermarket|supermercato|conad|\bcoop\b|esselunga|lidl|carrefour|spar\b|big ?basket|blinkit|zepto|dmart|eurospin|pam\b/],
  ["DRINKS", "FOOD", /\bbeer|birra|\bwine|vino\b|cocktail/],
  ["MEAL", "FOOD", /restaurant|ristorante|trattoria|osteria|pizzeria|pizza|cafe|caff[eè]|\bbar\b|food|swiggy|zomato|deliveroo|glovo|\bmeal|coperto|burger|panin|kebab|bistro|hotel.*restaurant/]];
function guessDesc(x, txt) {   // = PC bxGuess; x = {desc, cat}
  const t = txt.toLowerCase(), has = (k, v) => listOf(k).includes(v);
  for (const [d0, c, re] of BX_KW) if (re.test(t)) {
    let d = d0;
    if (d === "MEAL") { const h = +((t.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/) || [])[1] ?? 13); d = h < 11 ? "BREAKFAST" : h < 16 ? "LUNCH" : "DINNER"; }
    if (!x.desc && has("description", d)) x.desc = d;
    if (!x.cat && has("category", c)) x.cat = c;
    break;
  }
  if (x.desc && !x.cat) x.cat = LEARN.desc_cat[x.desc] || "";
}
async function readBill(p) { const text = await billText(p); return {...detectFields(text), text, chars: text.length}; }
