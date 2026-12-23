"use strict";
// Alpex mobile – Excel report made on the phone, same layout as the PC (alpex.py make_xlsx): Expense Report (dashboard with editable From/To,
// 2-row company header, per-row SUM, ROUND conversion, TOTAL rows, signature), Trips (live SUMIFS + "✔ matches" check), Receipts (photos), AlpexData (hidden).
// No library: small .xlsx writer (styles, merges, formulas WITH their calculated values so every viewer shows numbers, pictures) + stored zip.
const XENC = new TextEncoder();
const XCRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function xcrc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = XCRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function xzip(files) {   // stored (no compression): photos are JPEG already
  const parts = [], cen = []; let off = 0;
  for (const f of files) {
    const nm = XENC.encode(f.name), d = f.data, crc = xcrc32(d);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true);
    h.setUint32(14, crc, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(h.buffer), nm, d);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    cen.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + d.length;
  }
  const csz = cen.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csz, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cen, new Uint8Array(e.buffer)], {type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}
const XX = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const colL = n => { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const NS_M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", RT = NS_R;
const XHEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const xrels = list => XENC.encode(`${XHEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join("")}</Relationships>`);

class XBook {
  constructor() {
    this.sheets = []; this.fonts = ['<font><sz val="10"/><name val="Arial"/></font>'];
    this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    this.borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>']; this.fmts = [];
    this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']; this.map = {};
  }
  idx(arr, xml) { let i = arr.indexOf(xml); if (i < 0) { arr.push(xml); i = arr.length - 1; } return i; }
  style(o) {   // o: {sz, b, col, fill, box, fmt, h, v, wrap}
    o = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false && v !== 0 && v !== ""));
    const key = JSON.stringify(o); if (key in this.map) return this.map[key];
    const f = this.idx(this.fonts, `<font>${o.b ? "<b/>" : ""}<sz val="${o.sz || 10}"/>${o.col ? `<color rgb="FF${o.col}"/>` : ""}<name val="Arial"/></font>`);
    const fi = o.fill ? this.idx(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${o.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = n => `<${n} style="thin"><color rgb="FF999999"/></${n}>`;
    const bd = o.box ? this.idx(this.borders, `<border>${side("left")}${side("right")}${side("top")}${side("bottom")}<diagonal/></border>`) : 0;
    const nf = o.fmt ? 164 + this.idx(this.fmts, o.fmt) : 0;
    const al = o.h || o.v || o.wrap ? `<alignment${o.h ? ` horizontal="${o.h}"` : ""}${o.v ? ` vertical="${o.v}"` : ""}${o.wrap ? ' wrapText="1"' : ""}/>` : "";
    this.xfs.push(`<xf numFmtId="${nf}" fontId="${f}" fillId="${fi}" borderId="${bd}" xfId="0"${nf ? ' applyNumberFormat="1"' : ""}${f ? ' applyFont="1"' : ""}${fi ? ' applyFill="1"' : ""}${bd ? ' applyBorder="1"' : ""}${al ? ` applyAlignment="1">${al}</xf>` : "/>"}`);
    return this.map[key] = this.xfs.length - 1;
  }
  sheet(name) { const s = {name, cells: {}, merges: [], cols: {}, rows: {}, imgs: [], state: null, freeze: null, filter: null, landscape: false}; this.sheets.push(s); return s; }
  cellXml(c) {
    const ref = colL(c.c) + c.r, s = c.st ? ` s="${this.style(c.st)}"` : "";
    if (c.f != null) {
      if (typeof c.cv === "string") return `<c r="${ref}"${s} t="str"><f>${XX(c.f)}</f><v>${XX(c.cv)}</v></c>`;
      return `<c r="${ref}"${s}><f>${XX(c.f)}</f>${c.cv != null ? `<v>${c.cv}</v>` : ""}</c>`;
    }
    const v = c.v;
    if (v == null || v === "") return `<c r="${ref}"${s}/>`;
    if (typeof v === "number") return `<c r="${ref}"${s}><v>${v}</v></c>`;
    if (v.d) return `<c r="${ref}"${s}><v>${Math.round((Date.parse(v.d) - Date.parse("1899-12-30")) / 864e5)}</v></c>`;
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${XX(v)}</t></is></c>`;
  }
  sheetXml(s, drawing, first) {
    const rows = {}; for (const c of Object.values(s.cells)) (rows[c.r] = rows[c.r] || []).push(c);
    const rk = [...new Set([...Object.keys(rows), ...Object.keys(s.rows)].map(Number))].sort((a, b) => a - b);
    const sd = rk.map(r => `<row r="${r}"${s.rows[r] ? ` ht="${s.rows[r]}" customHeight="1"` : ""}>${(rows[r] || []).sort((a, b) => a.c - b.c).map(c => this.cellXml(c)).join("")}</row>`).join("");
    const cols = Object.keys(s.cols).length ? `<cols>${Object.keys(s.cols).map(Number).sort((a, b) => a - b).map(c => `<col min="${c}" max="${c}" width="${s.cols[c]}" customWidth="1"/>`).join("")}</cols>` : "";
    let pane = "";
    if (s.freeze) { const [fr, fc] = s.freeze; pane = `<pane${fc > 1 ? ` xSplit="${fc - 1}"` : ""}${fr > 1 ? ` ySplit="${fr - 1}"` : ""} topLeftCell="${colL(fc)}${fr}" activePane="${fc > 1 && fr > 1 ? "bottomRight" : fr > 1 ? "bottomLeft" : "topRight"}" state="frozen"/>`; }
    const merges = s.merges.length ? `<mergeCells count="${s.merges.length}">${s.merges.map(([r1, c1, r2, c2]) => `<mergeCell ref="${colL(c1)}${r1}:${colL(c2)}${r2}"/>`).join("")}</mergeCells>` : "";
    return `${XHEAD}<worksheet xmlns="${NS_M}" xmlns:r="${NS_R}">${s.landscape ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : ""}<sheetViews><sheetView workbookViewId="0"${first ? ' tabSelected="1"' : ""}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${sd}</sheetData>${s.filter ? `<autoFilter ref="${s.filter}"/>` : ""}${merges}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>${s.landscape ? '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>' : ""}${drawing}</worksheet>`;
  }
  build() {
    const files = [], ct = [], wbRels = []; let img = 0, drw = 0;
    this.sheets.forEach((s, i) => {
      const n = i + 1; let drawing = "";
      if (s.imgs.length) {
        drw++; const dRels = [], anchors = [];
        s.imgs.forEach((im, k) => {
          img++; files.push({name: `xl/media/image${img}.jpeg`, data: im.bytes});
          dRels.push(`<Relationship Id="rId${k + 1}" Type="${RT}/image" Target="../media/image${img}.jpeg"/>`);
          const cx = Math.round(im.cx * 9525), cy = Math.round(im.cy * 9525);
          anchors.push(`<xdr:oneCellAnchor><xdr:from><xdr:col>${im.col - 1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${im.row - 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${k + 2}" name="Picture ${k + 1}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${k + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`);
        });
        files.push({name: `xl/drawings/drawing${drw}.xml`, data: XENC.encode(`${XHEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}">${anchors.join("")}</xdr:wsDr>`)});
        files.push({name: `xl/drawings/_rels/drawing${drw}.xml.rels`, data: xrels(dRels)});
        files.push({name: `xl/worksheets/_rels/sheet${n}.xml.rels`, data: xrels([`<Relationship Id="rId1" Type="${RT}/drawing" Target="../drawings/drawing${drw}.xml"/>`])});
        ct.push(`<Override PartName="/xl/drawings/drawing${drw}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
        drawing = '<drawing r:id="rId1"/>';
      }
      files.push({name: `xl/worksheets/sheet${n}.xml`, data: XENC.encode(this.sheetXml(s, drawing, i === 0))});
      ct.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
      wbRels.push(`<Relationship Id="rId${n}" Type="${RT}/worksheet" Target="worksheets/sheet${n}.xml"/>`);
    });
    const ns = this.sheets.length;
    wbRels.push(`<Relationship Id="rId${ns + 1}" Type="${RT}/styles" Target="styles.xml"/>`);
    const styles = `${XHEAD}<styleSheet xmlns="${NS_M}">${this.fmts.length ? `<numFmts count="${this.fmts.length}">${this.fmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${XX(f)}"/>`).join("")}</numFmts>` : ""}<fonts count="${this.fonts.length}">${this.fonts.join("")}</fonts><fills count="${this.fills.length}">${this.fills.join("")}</fills><borders count="${this.borders.length}">${this.borders.join("")}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.xfs.length}">${this.xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    const wb = `${XHEAD}<workbook xmlns="${NS_M}" xmlns:r="${NS_R}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${this.sheets.map((s, i) => `<sheet name="${XX(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
    const types = `${XHEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${ct.join("")}</Types>`;
    return xzip([{name: "[Content_Types].xml", data: XENC.encode(types)}, {name: "_rels/.rels", data: xrels([`<Relationship Id="rId1" Type="${RT}/officeDocument" Target="xl/workbook.xml"/>`])},
                 {name: "xl/workbook.xml", data: XENC.encode(wb)}, {name: "xl/_rels/workbook.xml.rels", data: xrels(wbRels)}, {name: "xl/styles.xml", data: XENC.encode(styles)}, ...files]);
  }
}
const xset = (s, r, c, v, st, f, cv) => { s.cells[r + "," + c] = {r, c, v, st: st || null, f, cv}; };
function xlFmt(cur) {   // same number formats as the PC (xl_fmt)
  const [sym, dec] = CURR[cur] || [cur, 2], z = dec ? "0." + "0".repeat(dec) : "0";
  if (cur === "INR") return `[=0]"₹ -";[>=100000]"₹ "##\\,##\\,##${z};"₹ "##,##${z}`;
  return `"${sym} "#,##${z};-"${sym} "#,##${z};"${sym} -"`;
}

async function buildXlsx(R) {
  const B = new XBook(), p = R.p, data = R.rows, home = R.home, HE = R.HEADS, CONVN = 4, GREY = "F2F2F2", TOT = "E8E8E8", DASH = "FFF4D6";
  const ws = B.sheet("Expense Report"); ws.landscape = true;
  const C = ["Sr No", "Date [dd/mm/yy]", "Full Description of expense made", "Identifier", "Person", "Receipt No."];
  const hc0 = C.length + 1, tcol = hc0 + HE.length, ccol = R.conv ? tcol + 1 : null, curcol = (ccol || tcol) + 1, cntcol = curcol + 1, paycol = cntcol + 1, rcol = paycol + 1, tripcol = rcol + 1, last = tripcol;
  // value of one bill in a column, in cents (head columns, Total, Total converted) -> used for the calculated values next to every formula
  const cv = (r, col) => col === tcol ? r.amount_cents : col === ccol ? (r.conv_cents || 0) : (col >= hc0 && col < tcol && r.head === HE[col - hc0] ? r.amount_cents : 0);
  const sumC = (rows, col) => rows.reduce((a, r) => a + cv(r, col), 0) / 100;
  const widths = {1: 6, 2: 11, 3: 36, 4: 16, 5: 10, 6: 11, [tcol]: 14, [curcol]: 9, [cntcol]: 12, [paycol]: 13, [rcol]: 40, [tripcol]: 12}; if (ccol) widths[ccol] = 16;
  for (let c = 1; c <= last; c++) ws.cols[c] = widths[c] || 13;
  const emp = `${p.title || ""} ${p.name}`.trim();
  ws.merges.push([1, 1, 1, last - 3]); xset(ws, 1, 1, p.company || "", {sz: 14, b: 1});
  ws.merges.push([2, 1, 2, last - 3]); xset(ws, 2, 1, p.company_address || "", {sz: 9});
  if (R.logo) ws.imgs.push({...R.logo, row: 1, col: last - 1, cx: 200, cy: 40});
  [["Date of submission", {d: R.subdate}], ["Purpose", R.purpose], ["Name of Employee :", emp], ["Period of expense :", `${dmyP(R.from)} to ${dmyP(R.to)}`]].forEach(([k, v], i) => {
    const r = 4 + i; xset(ws, r, 1, k, {b: 1, box: 1}); xset(ws, r, 2, null, {box: 1}); ws.merges.push([r, 1, r, 2]);
    xset(ws, r, 3, v, {box: 1, h: "left", fmt: v && v.d ? "DD-MMM-YY" : undefined});
  });
  const curs = R.curs.length ? R.curs : [home];
  const rateList = Object.entries(R.rates).filter(([k]) => curs.includes(k));
  const curTxt = R.conv ? home : curs.join(" / "), rateTxt = R.conv ? rateList.map(([k, v]) => `1 ${k} = ${v}`).join(", ") : "1.00";
  [[4, tcol - 2, "Currency", 1], [4, tcol - 1, "Rate", 1], [5, tcol - 2, curTxt, 0], [5, tcol - 1, rateTxt, 0]].forEach(([r, c, v, b]) => xset(ws, r, c, v, {b, box: 1, h: "center", wrap: 1}));
  const n = data.length, dashTop = 11, hdr = dashTop + 3 + curs.length + (R.conv ? 1 : 0) + 2, first = hdr + 2, lastr = first + Math.max(n, 1) - 1;
  const rng = col => `$${colL(col)}$${first}:$${colL(col)}$${lastr}`;
  const sumCols = [...Array(tcol - hc0 + 1).keys()].map(j => hc0 + j).concat(ccol ? [ccol] : []);
  // dashboard (top): editable From / To drives every figure
  xset(ws, dashTop, 1, "DASHBOARD", {sz: 12, b: 1}); xset(ws, dashTop, 3, "Change From / To to recalculate", {sz: 8, col: "777777"});
  xset(ws, dashTop + 1, 1, "From", {b: 1}); xset(ws, dashTop + 2, 1, "To", {b: 1});
  const dst = {fmt: "DD-MMM-YY", fill: DASH, b: 1, box: 1};
  xset(ws, dashTop + 1, 2, R.from ? {d: R.from} : null, dst); xset(ws, dashTop + 2, 2, R.to ? {d: R.to} : null, dst);
  const FROM = `$B$${dashTop + 1}`, TO = `$B$${dashTop + 2}`, dcrit = `${rng(2)},">="&${FROM},${rng(2)},"<="&${TO}`;
  xset(ws, dashTop + 1, 3, "Bills in range", {b: 1}); xset(ws, dashTop + 1, 4, null, {b: 1}, `COUNTIFS(${dcrit})`, n);
  const r0 = dashTop + 3;
  HE.forEach((h, j) => xset(ws, r0, hc0 + j, h, {sz: 8, b: 1, wrap: 1, h: "center", v: "center", fill: GREY, box: 1}));
  xset(ws, r0, tcol, "TOTAL", {sz: 9, b: 1, fill: GREY, box: 1, h: "center"}); xset(ws, r0, 6, "Currency", {sz: 9, b: 1, fill: GREY, box: 1, h: "center"});
  if (ccol) xset(ws, r0, ccol, `TOTAL (${home})`, {sz: 9, b: 1, fill: GREY, box: 1});
  ws.rows[r0] = 36;
  curs.forEach((cur, k) => {
    const rr = r0 + 1 + k, rs = data.filter(r => r.currency === cur);
    xset(ws, rr, 3, "Spent in range", {b: 1}); xset(ws, rr, 6, cur, {b: 1, box: 1, h: "center"});
    for (const col of sumCols) xset(ws, rr, col, null, {fmt: xlFmt(col === ccol ? home : cur), fill: DASH, box: 1, b: col === tcol || col === ccol}, `SUMIFS(${rng(col)},${dcrit},${rng(curcol)},"${cur}")`, sumC(rs, col));
  });
  if (R.conv) {
    const rr = r0 + 1 + curs.length;
    xset(ws, rr, 3, `Grand total in ${home}`, {b: 1});
    xset(ws, rr, ccol, null, {fmt: xlFmt(home), sz: 11, b: 1, fill: DASH, box: 1}, `SUMIFS(${rng(ccol)},${dcrit})`, sumC(data, ccol));
    xset(ws, rr, hc0, "Rates: " + rateList.map(([k, v]) => `1 ${k} = ${v} ${home}`).join(", "), {sz: 8});
  }
  // table header (2 rows, conveyance group)
  C.forEach((h, j) => { ws.merges.push([hdr, j + 1, hdr + 1, j + 1]); xset(ws, hdr, j + 1, h); });
  ws.merges.push([hdr, hc0, hdr, hc0 + CONVN - 1]); xset(ws, hdr, hc0, "Conveyance & Local travel");
  HE.forEach((h, j) => { if (j < CONVN) xset(ws, hdr + 1, hc0 + j, h); else { ws.merges.push([hdr, hc0 + j, hdr + 1, hc0 + j]); xset(ws, hdr, hc0 + j, h); } });
  [[tcol, "Total"], [ccol, `Total (${home})`], [curcol, "Currency"], [cntcol, "Country"], [paycol, "Payment"], [rcol, "Remarks"], [tripcol, "Trip No."]].forEach(([col, t]) => { if (col) { ws.merges.push([hdr, col, hdr + 1, col]); xset(ws, hdr, col, t); } });
  for (const rr of [hdr, hdr + 1]) { ws.rows[rr] = 30; for (let col = 1; col <= last; col++) { const c = ws.cells[rr + "," + col]; xset(ws, rr, col, c ? c.v : null, {fill: GREY, sz: 9, b: 1, box: 1, wrap: 1, h: "center", v: "center"}); } }
  // bills
  data.forEach((r, i) => {
    const rr = first + i;
    [i + 1, {d: r.date}, r.description, r.category || null, r.person || null, r.receipt_no].forEach((v, j) => xset(ws, rr, j + 1, v, {box: 1, fmt: j === 1 ? "DD-MMM-YY" : undefined, h: [0, 1, 5].includes(j) ? "center" : undefined}));
    [[curcol, r.currency], [cntcol, r.country], [paycol, r.payment], [tripcol, r.trip_code || "No trip"]].forEach(([c, v]) => xset(ws, rr, c, v || null, {box: 1, h: "center"}));
    HE.forEach((h, j) => xset(ws, rr, hc0 + j, r.head === h ? r.amount_cents / 100 : null, {fmt: xlFmt(r.currency), box: 1}));
    xset(ws, rr, tcol, null, {fmt: xlFmt(r.currency), b: 1, box: 1}, `SUM(${colL(hc0)}${rr}:${colL(tcol - 1)}${rr})`, r.amount_cents / 100);
    if (ccol) xset(ws, rr, ccol, null, {fmt: xlFmt(home), box: 1}, `ROUND(${colL(tcol)}${rr}*${r.currency === home ? "1" : R.rates[r.currency]},2)`, r.conv_cents / 100);
    xset(ws, rr, rcol, r.remarks || null, {sz: 9, box: 1, wrap: 1, v: "top"});
  });
  // bottom totals per currency
  const br = lastr + 2;
  curs.forEach((cur, k) => {
    const rr = br + k, rs = data.filter(r => r.currency === cur);
    for (let col = 1; col <= last; col++) xset(ws, rr, col, null, {fill: TOT, box: 1});
    xset(ws, rr, 2, curs.length === 1 ? "TOTAL" : `TOTAL ${cur}`, {sz: 11, b: 1, fill: TOT, box: 1}); xset(ws, rr, curcol, cur, {b: 1, fill: TOT, box: 1});
    for (const col of sumCols) xset(ws, rr, col, null, {fmt: xlFmt(col === ccol ? home : cur), b: 1, fill: TOT, box: 1}, `SUMIF(${rng(curcol)},"${cur}",${rng(col)})`, sumC(rs, col));
  });
  if (ccol) {
    const rr = br + curs.length;
    for (let col = 1; col <= last; col++) xset(ws, rr, col, null, {fill: TOT, box: 1});
    xset(ws, rr, 2, `GRAND TOTAL (${home})`, {sz: 11, b: 1, fill: TOT, box: 1});
    xset(ws, rr, ccol, null, {fmt: xlFmt(home), sz: 11, b: 1, fill: TOT, box: 1}, `SUM(${rng(ccol)})`, sumC(data, ccol));
  }
  // signatures
  const sr = br + curs.length + 3;
  xset(ws, sr, 2, "Signature of Employee", {b: 1});
  if (R.sig) { const sc = Math.min(160 / R.sig.w, 55 / R.sig.h); ws.imgs.push({...R.sig, row: sr + 1, col: 2, cx: R.sig.w * sc, cy: R.sig.h * sc}); }
  xset(ws, sr + 4, 2, emp, {b: 1}); xset(ws, sr, tcol - 2, "Signature of Supervisor", {b: 1}); xset(ws, sr + 4, tcol - 2, p.supervisor || "", {b: 1});
  ws.freeze = [first, 4]; if (n) ws.filter = `A${hdr + 1}:${colL(last)}${lastr}`;
  // trip-wise sheet: live SUMIFS on the expense sheet (Trip No. + Currency), totals cross-checked against the sheet
  if (R.trip_page && data.some(r => r.trip_id)) {   // off: trip-wise summary not wanted in the export
    const ts = B.sheet("Trips"); ts.landscape = true;
    const xr = col => `'Expense Report'!$${colL(col)}$${first}:$${colL(col)}$${lastr}`;
    xset(ts, 1, 1, "TRIP-WISE SUMMARY", {sz: 14, b: 1}); xset(ts, 2, 1, `${emp} · Period ${dmyP(R.from)} to ${dmyP(R.to)}`, {});
    const th = ["Trip No.", "Site / destination", "From", "To", "Days", "Bills", "Currency", ...HE, "TOTAL", ...(ccol ? [`TOTAL (${home})`] : [])];
    const h0c = 8, ttc = h0c + HE.length, tcc = ccol ? ttc + 1 : null, nSum = HE.length + 1 + (ccol ? 1 : 0), srcOf = j => j <= HE.length ? hc0 + j : ccol;
    th.forEach((h, j) => { xset(ts, 4, j + 1, h, {sz: 9, b: 1, fill: GREY, box: 1, wrap: 1, h: "center", v: "center"}); ts.cols[j + 1] = ({1: 12, 2: 26, 3: 11, 4: 11, 5: 6, 6: 6, 7: 9})[j + 1] || 14; });
    ts.rows[4] = 42;
    let rr = 5; const tFirst = rr, done = [];
    for (const g of R.trips) for (const cur of curs.filter(c => g.rows.some(r => r.currency === c))) {
      const gr = g.rows.filter(r => r.currency === cur);
      [g.code, g.site, g.start ? {d: g.start} : null, g.end ? {d: g.end} : (g.start ? "open" : null), g.start ? tripDays(g) : null]
        .forEach((v, j) => xset(ts, rr, j + 1, v, {b: j === 0, box: 1, fmt: j === 2 || j === 3 ? "DD-MMM-YY" : undefined, h: j !== 1 ? "center" : undefined}));
      xset(ts, rr, 6, null, {box: 1, h: "center"}, `COUNTIFS(${xr(tripcol)},A${rr},${xr(curcol)},G${rr})`, gr.length);
      xset(ts, rr, 7, cur, {box: 1, h: "center"});
      for (let j = 0; j < nSum; j++) xset(ts, rr, h0c + j, null, {fmt: xlFmt(srcOf(j) === ccol ? home : cur), box: 1, b: j >= HE.length}, `SUMIFS(${xr(srcOf(j))},${xr(tripcol)},$A${rr},${xr(curcol)},$G${rr})`, sumC(gr, srcOf(j)));
      done.push({cur, gr}); rr++;
    }
    const tLast = rr - 1; rr++;
    for (const cur of curs) {
      const tr = done.filter(x => x.cur === cur).flatMap(x => x.gr), all = data.filter(r => r.currency === cur);
      for (let col = 1; col <= (tcc || ttc); col++) xset(ts, rr, col, null, {fill: TOT, box: 1});
      xset(ts, rr, 1, curs.length === 1 ? "TOTAL" : `TOTAL ${cur}`, {sz: 11, b: 1, fill: TOT, box: 1}); xset(ts, rr, 7, cur, {b: 1, fill: TOT, box: 1});
      xset(ts, rr, 6, null, {b: 1, fill: TOT, box: 1}, `SUMIF($G$${tFirst}:$G$${tLast},"${cur}",F${tFirst}:F${tLast})`, tr.length);
      for (let j = 0; j < nSum; j++) { const col = h0c + j; xset(ts, rr, col, null, {fmt: xlFmt(col === tcc ? home : cur), b: 1, fill: TOT, box: 1}, `SUMIF($G$${tFirst}:$G$${tLast},"${cur}",${colL(col)}${tFirst}:${colL(col)}${tLast})`, sumC(tr, srcOf(j))); }
      const okv = sumC(tr, tcol) === sumC(all, tcol) ? "✔ matches expense sheet" : "✖ CHECK";
      xset(ts, rr, ttc + (ccol ? 2 : 1), null, {sz: 9, b: 1, col: "137333"}, `IF(ROUND(${colL(ttc)}${rr}-SUMIF(${xr(curcol)},"${cur}",${xr(tcol)}),2)=0,"✔ matches expense sheet","✖ CHECK")`, okv);
      rr++;
    }
    if (ccol) {
      for (let col = 1; col <= tcc; col++) xset(ts, rr, col, null, {fill: TOT, box: 1});
      xset(ts, rr, 1, `GRAND TOTAL (${home})`, {sz: 11, b: 1, fill: TOT, box: 1});
      xset(ts, rr, tcc, null, {fmt: xlFmt(home), sz: 11, b: 1, fill: TOT, box: 1}, `SUM(${colL(tcc)}${tFirst}:${colL(tcc)}${tLast})`, sumC(done.flatMap(x => x.gr), ccol));
    }
    ts.freeze = [5, 2];
  }
  // receipts sheet with the bill photos
  const rs = B.sheet("Receipts"); rs.cols[1] = 14; rs.cols[2] = 60; let row = 1;
  for (const r of data) {
    xset(rs, row, 1, r.receipt_no, {sz: 12, b: 1});
    xset(rs, row, 2, `${dmyP(r.date)} | ${r.description} | ${fmt(r.amount_cents, r.currency)}` + (r.remarks ? ` | ${r.remarks}` : ""), {}); row++;
    for (const ph of r.photos) {
      if (ph.kind === "pdf") { xset(rs, row, 2, `PDF attachment: ${ph.name} (see PDF report)`, {sz: 9, col: "777777"}); row++; continue; }   // same as the PC
      const sc = Math.min(420 / ph.w, 520 / ph.h); rs.imgs.push({...ph, row, col: 2, cx: ph.w * sc, cy: ph.h * sc}); row += Math.floor(ph.h * sc / 20) + 2; }
    row++;
  }
  // hidden machine-readable copy of the bills (same as the PC: Analysis → Team reads it exactly)
  const ad = B.sheet("AlpexData"); ad.state = "veryHidden"; const js = JSON.stringify(R.payload);
  for (let i = 0; i < js.length; i += 30000) xset(ad, i / 30000 + 1, 1, js.slice(i, i + 30000));
  return B.build();
}
