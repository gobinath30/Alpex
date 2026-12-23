"use strict";
// Alpex mobile – PDF writer + company expense report (same layout as the PC version, alpex.py make_pdf). No outside libraries.
const MM = 72 / 25.4;
const WIN = {0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A,
  0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F};
const RUPEE = "₹";
const winCode = ch => { const u = ch.codePointAt(0); if (u < 128 || (u >= 0xA0 && u <= 0xFF)) return u; return WIN[u] ?? 63; };
const canEncode = s => [...s].every(ch => ch === RUPEE || winCode(ch) !== 63 || ch === "?");
function textW(s, size, bold) { const t = bold ? HELVB : HELV; let w = 0; for (const ch of String(s)) w += ch === RUPEE ? 556 : t[winCode(ch)] || 556; return w * size / 1000; }
const pdfStr = s => "(" + [...String(s)].map(ch => { const c = winCode(ch); return c === 40 || c === 41 || c === 92 ? "\\" + String.fromCharCode(c) : c < 32 || c > 126 ? "\\" + c.toString(8).padStart(3, "0") : String.fromCharCode(c); }).join("") + ")";
const n2 = v => (Math.round(v * 100) / 100).toString();

class PDFDoc {
  constructor() { this.pages = []; this.images = []; this.files = []; this.info = {}; }
  page(w, h) { const p = {w, h, ops: [], imgs: new Set()}; this.pages.push(p); return p; }
  image(bytes, w, h) { const im = {bytes, w, h, name: "Im" + (this.images.length + 1)}; this.images.push(im); return im; }
  attach(name, bytes) { this.files.push({name, bytes}); }
  build() {
    const enc = new TextEncoder(), parts = [], offs = []; let pos = 0;
    const put = x => { const b = typeof x === "string" ? latin1(x) : x; parts.push(b); pos += b.length; };
    const latin1 = s => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    let nObj = 0; const objs = [];   // [id, header-string, optional stream bytes]
    const obj = (dict, stream) => { const id = ++nObj; objs.push([id, dict, stream]); return id; };
    const F1 = obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const F2 = obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    for (const im of this.images) im.id = obj(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>`, im.bytes);
    const pagesId = nObj + 1 + 0; nObj++; objs.push([pagesId, null]);   // placeholder, filled below
    const kids = [];
    for (const p of this.pages) {
      const content = latin1(p.ops.join("\n"));
      const cid = obj(`<< /Length ${content.length} >>`, content);
      const xo = [...p.imgs].map(im => `/${im.name} ${im.id} 0 R`).join(" ");
      kids.push(obj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${n2(p.w)} ${n2(p.h)}] /Contents ${cid} 0 R /Resources << /Font << /F1 ${F1} 0 R /F2 ${F2} 0 R >> /XObject << ${xo} >> >> >>`));
    }
    objs.find(o => o[0] === pagesId)[1] = `<< /Type /Pages /Kids [${kids.map(k => k + " 0 R").join(" ")}] /Count ${kids.length} >>`;
    let names = "";
    if (this.files.length) {
      const fs = this.files.map(f => { const ef = obj(`<< /Type /EmbeddedFile /Subtype /application#2Fjson /Length ${f.bytes.length} >>`, f.bytes);
        return [f.name, obj(`<< /Type /Filespec /F ${pdfStr(f.name)} /UF ${pdfStr(f.name)} /EF << /F ${ef} 0 R >> >>`)]; });
      names = ` /Names << /EmbeddedFiles << /Names [${fs.map(([n, id]) => `${pdfStr(n)} ${id} 0 R`).join(" ")}] >> >>`;
    }
    const cat = obj(`<< /Type /Catalog /Pages ${pagesId} 0 R${names} >>`);
    const info = obj(`<< ${Object.entries(this.info).map(([k, v]) => `/${k} ${pdfStr(v)}`).join(" ")} /Producer (Alpex mobile) >>`);
    put("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    objs.sort((a, b) => a[0] - b[0]);
    for (const [id, dict, stream] of objs) {
      offs[id] = pos; put(`${id} 0 obj\n${dict}\n`);
      if (stream) { put("stream\n"); put(stream); put("\nendstream\n"); }
      put("endobj\n");
    }
    const xref = pos;
    put(`xref\n0 ${nObj + 1}\n0000000000 65535 f \n` + Array.from({length: nObj}, (_, i) => String(offs[i + 1]).padStart(10, "0") + " 00000 n \n").join(""));
    put(`trailer\n<< /Size ${nObj + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(pos); let o = 0; for (const b of parts) { out.set(b, o); o += b.length; } return out;
  }
}

// drawing helpers on a page (PDF y axis is bottom-up; callers use top-down y)
function PG(pg) {
  const H = pg.h, ops = pg.ops;
  const api = {
    text(x, yTop, s, size, bold, align) {   // yTop = baseline measured from the top
      s = String(s ?? ""); const w = textW(s, size, bold); if (align === "r") x -= w; else if (align === "c") x -= w / 2;
      const y = H - yTop; let cx = x;
      for (const part of s.split(/(₹)/)) {
        if (!part) continue;
        if (part === RUPEE) { api.rupee(cx, y, size, bold); cx += 0.556 * size; continue; }
        ops.push(`BT /${bold ? "F2" : "F1"} ${n2(size)} Tf ${n2(cx)} ${n2(y)} Td ${pdfStr(part)} Tj ET`); cx += textW(part, size, bold);
      }
    },
    rupee(x, y, size, bold) {   // ₹ is not in the PDF standard fonts -> drawn as lines
      const k = size / 1000, X = v => n2(x + v * k), Y = v => n2(y + v * k);
      ops.push(`q ${n2((bold ? 80 : 62) * k)} w 1 J 1 j 0 G ${X(70)} ${Y(700)} m ${X(500)} ${Y(700)} l S ${X(70)} ${Y(585)} m ${X(500)} ${Y(585)} l S ` +
               `${X(130)} ${Y(700)} m ${X(430)} ${Y(700)} ${X(430)} ${Y(470)} ${X(130)} ${Y(470)} c ${X(110)} ${Y(470)} l ${X(420)} ${Y(0)} l S Q`);
    },
    line(x1, y1, x2, y2, w) { ops.push(`q ${n2(w)} w 0 G ${n2(x1)} ${n2(H - y1)} m ${n2(x2)} ${n2(H - y2)} l S Q`); },
    rect(x, yTop, w, h, lw, fill) {
      if (fill) ops.push(`q ${fill} rg ${n2(x)} ${n2(H - yTop - h)} ${n2(w)} ${n2(h)} re f Q`);
      if (lw) ops.push(`q ${n2(lw)} w 0 G ${n2(x)} ${n2(H - yTop - h)} ${n2(w)} ${n2(h)} re S Q`);
    },
    image(im, x, yTop, w, h) { pg.imgs.add(im); ops.push(`q ${n2(w)} 0 0 ${n2(h)} ${n2(x)} ${n2(H - yTop - h)} cm /${im.name} Do Q`); }
  };
  return api;
}
function wrap(s, width, size, bold) {   // word wrap exactly like reportlab Paragraph (PC): long words are split, first piece fills the current line
  const out = [], sp = textW(" ", size, bold), cw = ch => textW(ch, size, bold);
  for (const para of String(s ?? "").split("\n")) {
    let line = "", lw = 0;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const ww = textW(word, size, bold), need = line ? lw + sp + ww : ww;
      if (need <= width) { line = line ? line + " " + word : word; lw = need; continue; }
      if (ww > width) {   // reportlab splitLongWords: _splitWord(word, rest of this line, then full lines)
        let avail = line ? width - sp - lw : width, piece = "", pw = 0, pieces = [];
        for (const ch of word) { const w = cw(ch); if (pw + w > avail) { pieces.push(piece); piece = ch; pw = w; avail = width; } else { piece += ch; pw += w; } }
        pieces.push(piece);
        const firstP = pieces.shift(); if (line) out.push(firstP ? line + " " + firstP : line); else out.push(firstP);
        while (pieces.length > 1) out.push(pieces.shift());
        line = pieces[0] || ""; lw = textW(line, size, bold);
      } else { out.push(line); line = word; lw = ww; }
    }
    out.push(line);
  }
  return out.length ? out : [""];
}

// ---------------------------------------------------------------- report (port of make_pdf)
async function buildReport(R) {
  const doc = new PDFDoc(), p = R.p, data = R.rows, HEADS = R.HEADS, CONV = 4;
  const A3W = 420 * MM, A3H = 297 * MM, A4W = 210 * MM, A4H = 297 * MM, usable = A3W / MM - 20;
  const fmtP = (c, cur) => pdfMoney(c, cur), dash = cur => pdfSym(cur) + " -";
  const emp = `${p.title || ""} ${p.name}`.trim();
  const logo = R.logo ? doc.image(R.logo.bytes, R.logo.w, R.logo.h) : null;
  const sig = R.sig ? doc.image(R.sig.bytes, R.sig.w, R.sig.h) : null;
  doc.info = {Title: `Expense report ${p.name}`, Author: p.name, Creator: "Alpex"};
  let pg, d, y;
  const sumPage = () => {
    pg = doc.page(A3W, A3H); d = PG(pg);
    if (logo) d.image(logo, A3W - 70 * MM, 10 * MM, 60 * MM, 12 * MM);   // drawImage(…, PH-22mm, 60mm, 12mm)
    d.text(A3W / 2, 11 * MM, p.company || "", 12, true, "c"); d.text(A3W / 2, 16 * MM, p.company_address || "", 9, false, "c");
    y = 20 * MM + FP;   // frame top + reportlab frame padding
  };
  const FP = 6, bottom = A3H - 10 * MM - FP;   // PC: Frame(10mm,10mm,…) has 6 pt padding on every side
  sumPage();
  // ---- header block: left (submission / purpose / name / period), right (currency / rate), bottoms aligned
  const curTxt = R.conv ? R.home : (R.curs.length ? R.curs : [R.home]).join(" / ");
  const rateTxt = R.conv ? Object.entries(R.rates).filter(([k]) => R.curs.includes(k)).map(([k, v]) => `1 ${k} = ${v}`).join(", ") : "1.00";
  const L = [["Date of submission", dmyP(R.subdate)], ["Purpose", R.purpose || ""], ["Name of Employee :", emp], ["Period of expense :", `${dmyP(R.from)} to ${dmyP(R.to)}`]];
  const lw = [32 * MM, 75 * MM], lh = L.map((r, i) => i === 1 ? Math.max(wrap(r[1], lw[1] - 12, 7).length * 8.4, 9.6) + 6 : 15.6);
  const Rt = [["Currency", "Rate"], [curTxt, rateTxt]], rw = [28 * MM, 38 * MM];
  const rLines = wrap(rateTxt, rw[1] - 12, 7), rh = [15.6, Math.max(rLines.length * 8.4, 9.6) + 6];
  const topH = Math.max(lh.reduce((a, b) => a + b, 0), rh[0] + rh[1]), x0 = 10 * MM, yTop = (y += 0.3);   // +0.3 pt = measured vs the PC report
  { // PC: outer Table(hAlign LEFT) starts at frame x + 6; its cells have 3 pt top/bottom padding, inner tables bottom-aligned
    const x0 = 10 * MM + FP, y = yTop + 3;
    let yy = y + topH - lh.reduce((a, b) => a + b, 0);
    L.forEach((r, i) => {
      d.rect(x0, yy, lw[0], lh[i], 0.3); d.rect(x0 + lw[0], yy, lw[1], lh[i], 0.3);
      const mid = yy + lh[i] / 2;
      d.text(x0 + 6, mid + 2.9, r[0], 8, true);
      if (i === 1) { const ls = wrap(r[1], lw[1] - 12, 7); ls.forEach((t, k) => d.text(x0 + lw[0] + 6, mid - (ls.length - 1) * 4.2 + k * 8.4 + 2.5, t, 7)); }
      else d.text(x0 + lw[0] + 6, mid + 2.9, r[1], 8);
      yy += lh[i];
    });
    d.rect(x0, y + topH - lh.reduce((a, b) => a + b, 0), lw[0] + lw[1], lh.reduce((a, b) => a + b, 0), 0.5);
    // right table
    const rx = x0 + (110 + usable - 180) * MM; let ry = y + topH - rh[0] - rh[1];
    Rt.forEach((r, i) => {
      d.rect(rx, ry, rw[0], rh[i], 0.3); d.rect(rx + rw[0], ry, rw[1], rh[i], 0.3); const mid = ry + rh[i] / 2;
      d.text(rx + rw[0] / 2, mid + 2.9, r[0], 8, i === 0, "c");
      if (i === 0) d.text(rx + rw[0] + rw[1] / 2, mid + 2.9, r[1], 8, true, "c");
      else rLines.forEach((t, k) => d.text(rx + rw[0] + rw[1] / 2, mid - (rLines.length - 1) * 4.2 + k * 8.4 + 2.5, t, 7, false, "c"));
      ry += rh[i];
    });
    d.rect(rx, y + topH - rh[0] - rh[1], rw[0] + rw[1], rh[0] + rh[1], 0.5);
  }
  y += topH + 6 + 4 * MM;
  // ---- main table
  const info = ["Sr No", "Date [dd/mm/yy]", "Full Description of expense made", "Identifier", "Person", "Receipt No."];
  const widths = [9, 16, null, 24, 14, 16, ...HEADS.map(() => 17), 20, ...(R.conv ? [21] : [])];
  widths[2] = usable - widths.reduce((a, w) => a + (w || 0), 0);
  const W = widths.map(w => w * MM), single = R.curs.length <= 1;
  const tops = [info, ["Conveyance & Local travel"], HEADS.slice(CONV), ["Total"], R.conv ? [`Total (${R.home})`] : []];
  const table = makeTable(W, info.length, HEADS, CONV, R.conv ? `Total (${R.home})` : null, "main");
  const rows = data.map((r, i) => {
    const c = [{t: String(i + 1), a: "c"}, {t: dmyP(r.date), a: "c"}, {t: r.description, w: 1}, {t: r.category || "", w: 1}, {t: r.person || "", w: 1}, {t: r.receipt_no, a: "c"}];
    HEADS.forEach(h => c.push(r.head === h ? {t: fmtP(r.amount_cents, r.currency), a: "r"} : {t: ""}));
    c.push({t: fmtP(r.amount_cents, r.currency), a: "r"}); if (R.conv) c.push({t: fmtP(r.conv_cents, R.home), a: "r"});
    return {cells: c};
  });
  const totals = [];
  for (const cur of (R.curs.length ? R.curs : [R.home])) {
    const sub = data.filter(r => r.currency === cur), c = [{t: single ? "TOTAL" : `TOTAL ${cur}`, b: 1, span: 5}];
    HEADS.forEach(h => { const v = sub.filter(r => r.head === h).reduce((a, r) => a + r.amount_cents, 0); c.push({t: v ? fmtP(v, cur) : dash(cur), a: "r", b: 1}); });
    c.push({t: fmtP(sub.reduce((a, r) => a + r.amount_cents, 0), cur), a: "r", b: 1});
    if (R.conv) c.push({t: fmtP(sub.reduce((a, r) => a + r.conv_cents, 0), R.home), a: "r", b: 1});
    totals.push({cells: c, total: 1});
  }
  if (R.conv && !single) totals.push({cells: [{t: `GRAND TOTAL (${R.home})`, b: 1, span: 5}, ...Array(HEADS.length + 1).fill({t: ""}), {t: fmtP(data.reduce((a, r) => a + r.conv_cents, 0), R.home), a: "r", b: 1}], total: 1, grand: 1});
  y = drawTable(table, rows.concat(totals));
  // ---- signatures (kept together)
  const sigH = 9 * 1.2 + 6 + 16 * MM + 6 + 9 * 1.2 + 6;
  if (y + 10 * MM + sigH > bottom) sumPage(); else y += 10 * MM;
  const sx = x0 + FP + 6, sx2 = x0 + FP + (usable - 80) * MM + 6;   // PC: signature Table(hAlign LEFT) at frame x + 6, cell padding 6
  d.text(sx, y + 12, "Signature of Employee", 9, true); d.text(sx2, y + 12, "Signature of Supervisor", 9, true);
  y += 9 * 1.2 + 6;
  if (sig) { const sc = Math.min(45 * MM / sig.w, 16 * MM / sig.h); d.image(sig, sx, y + 3 + 16 * MM - sig.h * sc, sig.w * sc, sig.h * sc); }
  y += 16 * MM + 6;
  d.text(sx, y + 13, emp, 9, true); d.text(sx2, y + 13, p.supervisor || "", 9, true);
  // ---- trip-wise summary page
  if (R.trip_page) {
    sumPage();
    d.text(x0 + FP, y + 12, "TRIP-WISE SUMMARY", 12, true); y += 15;
    d.text(x0 + FP, y + 8, `${emp} · Period ${dmyP(R.from)} to ${dmyP(R.to)} · ${R.trips.length} group(s), ${data.length} bills`, 8); y += 9.6 + 4 * MM;
    const tw = [18, null, 16, 16, 10, 10, ...HEADS.map(() => 17), 20, ...(R.conv ? [21] : [])];
    tw[1] = usable - tw.reduce((a, w) => a + (w || 0), 0);
    const tt = makeTable(tw.map(w => w * MM), 6, HEADS, CONV, R.conv ? `Total (${R.home})` : null, "trip");
    const tb = [];
    for (const g of R.trips) {
      const gc = R.curs.filter(c => g.rows.some(r => r.currency === c));
      const days = g.start ? String(tripDays(g)) : "";   // open trip = up to today (same as PC)
      gc.forEach((cur, k) => {
        const sub = g.rows.filter(r => r.currency === cur);
        const c = k === 0 ? [{t: g.code, a: "c"}, {t: g.site + (gc.length === 1 ? "" : `  (${cur})`), w: 1}, {t: dmyP(g.start), a: "c"}, {t: g.end || !g.start ? dmyP(g.end) : "open", a: "c"}, {t: days, a: "c"}, {t: String(g.rows.length), a: "c"}]
                          : [{t: ""}, {t: `(${cur})`, w: 1}, {t: ""}, {t: ""}, {t: ""}, {t: ""}];
        HEADS.forEach(h => { const v = sub.filter(r => r.head === h).reduce((a, r) => a + r.amount_cents, 0); c.push(v ? {t: fmtP(v, cur), a: "r"} : {t: ""}); });
        c.push({t: fmtP(sub.reduce((a, r) => a + r.amount_cents, 0), cur), a: "r", b: 1});
        if (R.conv) c.push({t: fmtP(sub.reduce((a, r) => a + r.conv_cents, 0), R.home), a: "r", b: 1});
        tb.push({cells: c, cont: k > 0});
      });
      if (gc.length > 1 && R.conv) tb.push({cells: [{t: ""}, {t: `Trip total (${R.home})`, b: 1, w: 1}, {t: ""}, {t: ""}, {t: ""}, {t: ""}, ...Array(HEADS.length + 1).fill({t: ""}), {t: fmtP(g.rows.reduce((a, r) => a + r.conv_cents, 0), R.home), a: "r", b: 1}], cont: true});
    }
    for (const cur of (R.curs.length ? R.curs : [R.home])) {
      const sub = data.filter(r => r.currency === cur), c = [{t: single ? "TOTAL" : `TOTAL ${cur}`, b: 1, span: 5, from0: 1}];
      HEADS.forEach(h => { const v = sub.filter(r => r.head === h).reduce((a, r) => a + r.amount_cents, 0); c.push({t: v ? fmtP(v, cur) : dash(cur), a: "r", b: 1}); });
      c.push({t: fmtP(sub.reduce((a, r) => a + r.amount_cents, 0), cur), a: "r", b: 1});
      if (R.conv) c.push({t: fmtP(sub.reduce((a, r) => a + r.conv_cents, 0), R.home), a: "r", b: 1});
      tb.push({cells: c, total: 1});
    }
    if (R.conv && !single) tb.push({cells: [{t: `GRAND TOTAL (${R.home})`, b: 1, span: 5, from0: 1}, ...Array(HEADS.length + 1).fill({t: ""}), {t: fmtP(data.reduce((a, r) => a + r.conv_cents, 0), R.home), a: "r", b: 1}], total: 1});
    y = drawTable(tt, tb);
  }
  // ---- receipt pages (A4)
  const withPics = data.filter(r => (r.photos || []).length), pdfAfter = [];   // pdfAfter: {page (0-based), bytes, label} = PDF receipt pages to insert after that page
  if (withPics.length) {
    let rp = null, rd = null, ry = 0; const rTop = 12 * MM + FP, rBot = A4H - 14 * MM - FP, maxw = A4W - 30 * MM, rx = 15 * MM + FP;   // PC Frame(15mm,14mm,…) + 6 pt padding
    const newR = () => { rp = doc.page(A4W, A4H); rd = PG(rp); ry = rTop; };
    newR();
    for (const r of withPics) {
      let first = true;
      const pb = R.payload && (R.payload.bills || []).find(b => b.uid && b.uid === r.uid);
      if (ry > rTop && rBot - ry < 60 * MM) newR();   // PC CondPageBreak(60mm): a receipt number never alone at a page bottom
      for (const ph of r.photos) {
        const remL = first && r.remarks ? wrap(`Remarks: ${r.remarks}`, maxw - 2 * FP, 8.5) : [];
        const headH = first ? 15 + remL.length * 10.2 + 2 * MM : 0;
        const head = () => { if (first) { rd.text(rx, ry + 12, r.receipt_no, 12, true); ry += 15; remL.forEach(t => { rd.text(rx, ry + 8.5, t, 8.5); ry += 10.2; }); ry += 2 * MM; } };
        if (ph.kind === "pdf") {   // like the PC: a line on this page, the PDF's own pages right after it (stamped with the number), then a new page
          const ln = wrap(`PDF attachment: ${ph.name} (pages follow)`, maxw - 2 * FP, 8.5);
          if (ry + headH + ln.length * 10.2 > rBot && ry > rTop) newR();
          head(); ln.forEach(t => { rd.text(rx, ry + 8.5, t, 8.5); ry += 10.2; });
          const att = `bill_pdf_${pdfAfter.length + 1}.pdf`;   // the original file, embedded for the PC import
          pdfAfter.push({page: doc.pages.indexOf(rp), bytes: ph.bytes, label: r.receipt_no, att});
          if (pb) (pb.pdfs = pb.pdfs || []).push({att, name: ph.name});
          newR(); first = false; continue;
        }
        const im = doc.image(ph.bytes, ph.w, ph.h);
        if (pb) pb.photos.push(im.name);   // PC import takes these exact JPEG bytes
        const maxh = (ph.h / ph.w > 2.2 ? 235 : 104) * MM, sc = Math.min(maxw / ph.w, maxh / ph.h);
        if (ry + headH + ph.h * sc + 4 * MM > rBot && ry > rTop) newR();
        head(); rd.image(im, 15 * MM + (maxw - ph.w * sc) / 2, ry, ph.w * sc, ph.h * sc); ry += ph.h * sc + 4 * MM; first = false;
      }
    }
    if (ry === rTop && rp === doc.pages[doc.pages.length - 1] && !rp.ops.length) doc.pages.pop();   // no empty last page
  }
  doc.attach("alpex_data.json", new TextEncoder().encode(JSON.stringify(R.payload)));
  const out = doc.build();
  if (!pdfAfter.length) return out;
  // PDF receipts: insert their pages + the number stamp (same box as the PC), keep alpex_data.json, add the original PDFs for the PC import
  const {PDFDocument, StandardFonts, rgb} = PDFLib;
  const main = await PDFDocument.load(out), font = await main.embedFont(StandardFonts.HelveticaBold);
  let shift = 0;
  for (const a of pdfAfter) {
    const src = await PDFDocument.load(a.bytes, {ignoreEncryption: true}), pages = await main.copyPages(src, src.getPageIndices());
    pages.forEach((pg, i) => {
      main.insertPage(a.page + 1 + shift + i, pg);
      const {width: wd, height: ht} = pg.getMediaBox(), tw = font.widthOfTextAtSize(a.label, 11);
      pg.drawRectangle({x: wd - tw - 22, y: ht - 26, width: tw + 14, height: 18, color: rgb(1, 1, 1), borderColor: rgb(0, 0, 0), borderWidth: 1});
      pg.drawText(a.label, {x: wd - tw - 15, y: ht - 21, size: 11, font, color: rgb(0, 0, 0)});
    });
    shift += pages.length;
  }
  for (const a of pdfAfter) await main.attach(a.bytes, a.att, {mimeType: "application/pdf", description: "Alpex bill PDF"});
  return await main.save({useObjectStreams: false});

  // ---------- table helpers (closures over pg/d/y)
  function makeTable(W, nInfo, HEADS, CONV, convHead, kind) {
    const lead = 8.4, x = 10 * MM, heads = [...(kind === "main" ? ["Sr No", "Date [dd/mm/yy]", "Full Description of expense made", "Identifier", "Person", "Receipt No."]
                                                                 : ["Trip No.", "Site / destination", "From", "To", "Days", "Bills"])];
    const full = [...heads.map((h, i) => ({t: h, c: i})), ...HEADS.slice(CONV).map((h, i) => ({t: h, c: nInfo + CONV + i})), {t: "Total", c: nInfo + HEADS.length}];
    if (convHead) full.push({t: convHead, c: nInfo + HEADS.length + 1});
    const ln = (t, c, span = 1) => wrap(t, W.slice(c, c + span).reduce((a, b) => a + b, 0) - 4, 7, true).length;
    const r0 = ln("Conveyance & Local travel", nInfo, CONV) * lead + 6;
    const r1 = Math.max(...HEADS.slice(0, CONV).map((h, i) => ln(h, nInfo + i))) * lead + 6;
    const full2 = Math.max(...full.map(f => ln(f.t, f.c))) * lead + 6;
    const extra = Math.max(0, full2 - r0 - r1);
    return {W, x, nInfo, HEADS, CONV, full, h0: r0, h1: r1 + extra, lead};
  }
  function drawHeader(T) {
    const X = c => T.x + T.W.slice(0, c).reduce((a, b) => a + b, 0), totalW = T.W.reduce((a, b) => a + b, 0), H = T.h0 + T.h1;
    d.rect(T.x, y, totalW, H, 0, "0.949 0.949 0.949");
    const cellText = (t, cx, cw, cy, ch) => { const ls = wrap(t, cw - 4, 7, true); ls.forEach((s, k) => d.text(cx + cw / 2, cy + ch / 2 - (ls.length - 1) * T.lead / 2 + k * T.lead + 2.5, s, 7, true, "c")); };
    for (const f of T.full) { d.rect(X(f.c), y, T.W[f.c], H, 0.4); cellText(f.t, X(f.c), T.W[f.c], y, H); }
    const cw = T.W.slice(T.nInfo, T.nInfo + T.CONV).reduce((a, b) => a + b, 0);
    d.rect(X(T.nInfo), y, cw, T.h0, 0.4); cellText("Conveyance & Local travel", X(T.nInfo), cw, y, T.h0);
    T.HEADS.slice(0, T.CONV).forEach((h, i) => { d.rect(X(T.nInfo + i), y + T.h0, T.W[T.nInfo + i], T.h1, 0.4); cellText(h, X(T.nInfo + i), T.W[T.nInfo + i], y + T.h0, T.h1); });
    y += H;
  }
  function drawTable(T, rows) {
    const X = c => T.x + T.W.slice(0, c).reduce((a, b) => a + b, 0);
    drawHeader(T);
    let firstTotal = true;
    for (const row of rows) {
      // lay out cells (span = label over columns 1..5, or 0..5 on the trip page)
      const cells = []; let c = 0;
      for (const cell of row.cells) {
        if (cell.span) { const s = cell.from0 ? 0 : 1; if (!cell.from0) cells.push({c: 0, w: T.W[0], t: ""}); cells.push({...cell, c: s, w: T.W.slice(s, 6).reduce((a, b) => a + b, 0)}); c = 6; continue; }
        cells.push({...cell, c, w: T.W[c]}); c++;   // w = column width (overrides the cell's own "w" wrap flag)
      }
      const lines = cells.map(cl => cl.w ? (cl.t ? wrap(cl.t, cl.w - 4, 7, !!cl.b) : [""]) : [""]);
      const h = Math.max(...lines.map(l => l.length)) * T.lead + 6;
      if (y + h > bottom) { sumPage(); drawHeader(T); }
      for (let i = 0; i < cells.length; i++) {
        const cl = cells[i], cx = X(cl.c);
        d.rect(cx, y, cl.w, h, 0.4);
        lines[i].forEach((s, k) => {
          const by = y + h / 2 - (lines[i].length - 1) * T.lead / 2 + k * T.lead + 2.5;
          if (cl.a === "r") d.text(cx + cl.w - 2, by, s, 7, !!cl.b, "r"); else if (cl.a === "c") d.text(cx + cl.w / 2, by, s, 7, !!cl.b, "c"); else d.text(cx + 2, by, s, 7, !!cl.b);
        });
      }
      if (row.total && firstTotal) { d.line(T.x, y, X(T.W.length), y, 1); firstTotal = false; }
      y += h;
    }
    return y;
  }
}

// money / dates for the PDF (same as the PC: symbol + space + number; Indian grouping for INR)
function pdfSym(cur) { const s = (CURR[cur] || [cur])[0]; return canEncode(s) ? s : cur; }
function pdfMoney(cents, cur) { return pdfSym(cur) + " " + numFmt(cents, cur); }
function numFmt(cents, cur) {
  const dec = (CURR[cur] || [0, 2])[1], neg = cents < 0, v = Math.abs(cents) / 100;
  let [i, f] = v.toFixed(dec).split(".");
  if (cur === "INR" && i.length > 3) { const last = i.slice(-3); i = i.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last; }
  else i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + i + (f ? "." + f : "");
}
const MONS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function dmyP(iso) { if (!iso) return ""; const [y, m, d] = iso.split("-"); return `${d}-${MONS[+m - 1]}-${y.slice(2)}`; }
