// Print / Save as PDF, Excel, CSV and WhatsApp for any list or report.
// A page puts exportBar() in its header and calls wireExport() with a function that returns the rows
// (first row = column headings). Rows are built from what the person can already see, so role limits
// (teachers' own class, admin-only codes) carry over automatically.
import { state, esc, fmtDate, today, download, toCSV, waShare, toast } from "./core.js";

export const exportBar = () => `<div class="btn-row no-print export-bar">
  <button class="btn secondary sm" data-x="print" title="Print, or choose “Save as PDF” in the print window">🖨 Print / PDF</button>
  <button class="btn secondary sm" data-x="xlsx">Excel</button>
  <button class="btn secondary sm" data-x="csv">CSV</button>
  <button class="btn wa sm" data-x="wa">WhatsApp</button></div>`;

// opts: { title, rows, filename, shareRows? } (values or functions). shareRows, if given, is a shorter
// version of the rows for the WhatsApp message; the Excel file still has everything. Values may be swapped
// later (e.g. when a page changes tab) by assigning to the returned object.
export function wireExport(root, opts) {
  const cfg = { ...opts };
  const get = (k) => (typeof cfg[k] === "function" ? cfg[k]() : cfg[k]);
  const name = () => (get("filename") || get("title") || "export").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase();
  const clean = (list) => (list || []).map((r) => r.map((v) => (v === null || v === undefined ? "" : v)));
  const rows = (fn = cfg.rows) => clean(typeof fn === "function" ? fn() : fn);
  root.querySelectorAll(".export-bar [data-x]").forEach((b) => b.onclick = async () => {
    const x = b.dataset.x;
    if (x === "print") return printPage(root, get("title"));
    const data = rows();
    if (data.length < 2) return toast("Nothing to export yet.", "error");
    if (x === "csv") return download(`${name()}.csv`, "﻿" + toCSV(data));
    if (x === "xlsx") return download(`${name()}.xlsx`, xlsx(data, get("title")));
    return shareWhatsApp(get("title"), cfg.shareRows ? rows(cfg.shareRows) : data, data, `${name()}.xlsx`);
  });
  return cfg;
}

// Adds a heading (school, report, date) for the printout unless the page already has one.
function printPage(root, title) {
  let head = null;
  if (!root.querySelector(".print-only")) {
    head = document.createElement("div");
    head.className = "print-only";
    head.innerHTML = `<h2>${esc(state.settings.schoolName || "")} — ${esc(title || "")}</h2><p class="small">Printed ${fmtDate(today())}</p>`;
    root.prepend(head);
  }
  const before = document.title;
  document.title = `${title || "Report"} — ${state.settings.schoolName || ""}`;
  print();
  document.title = before;
  head?.remove();
}

// On phones that can share files, send the Excel file to WhatsApp (or anywhere) with a short message.
// Otherwise open WhatsApp with the report as text.
async function shareWhatsApp(title, shown, data, filename) {
  const text = asText(title, shown);
  const file = new File([xlsx(data, title)], filename, { type: XLSX_TYPE });
  if (navigator.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try { await navigator.share({ files: [file], title, text: `${title} — ${state.settings.schoolName || ""}` }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  window.open(waShare(text), "_blank");
}

const MAX_TEXT = 3500;
export function asText(title, data) {
  const [head, ...body] = data;
  const lines = [`*${title}*`, `${state.settings.schoolName || ""} · ${fmtDate(today())}`, ""];
  let shown = 0;
  for (const r of body) {
    const rest = r.slice(1).map((v, i) => (v === "" ? "" : `${head[i + 1]}: ${v}`)).filter(Boolean).join(", ");
    const line = `• ${r[0]}${rest ? ` — ${rest}` : ""}`;
    if (lines.join("\n").length + line.length > MAX_TEXT) break;
    lines.push(line);
    shown++;
  }
  if (shown < body.length) lines.push("", `…and ${body.length - shown} more. Download the Excel file from the school app for the full list.`);
  return lines.join("\n");
}

// ---- Minimal .xlsx writer (one sheet, bold heading row), so no extra library is needed. ----
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const colName = (i) => { let s = ""; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
// Plain numbers become numbers; things like phone numbers, codes with leading zeros and dates stay text.
const isNumber = (v) => typeof v === "number" || (/^-?(0|[1-9]\d{0,11})(\.\d+)?$/.test(String(v)));

export function xlsx(data, title = "Sheet1") {
  const sheetRows = data.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    const ref = `${colName(ci)}${ri + 1}`;
    const style = ri === 0 ? ' s="1"' : "";
    if (v === "") return "";
    return isNumber(v) && ri > 0 ? `<c r="${ref}"${style}><v>${Number(v)}</v></c>` : `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  }).join("")}</row>`).join("");
  const sheetName = xmlEsc(String(title).replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet1");
  const files = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>${sheetRows}</sheetData></worksheet>`,
  };
  return new Blob([zip(files)], { type: XLSX_TYPE });
}

// Uncompressed ("stored") zip: all an .xlsx needs.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder();
  const chunks = [], central = [];
  let offset = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = enc.encode(path), data = enc.encode(content), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [8, 0, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2]]
      .forEach(([o, v, n]) => (n === 4 ? local.setUint32(o, v, true) : local.setUint16(o, v, true)));
    const cen = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, offset, 4]]
      .forEach(([o, v, n]) => (n === 4 ? cen.setUint32(o, v, true) : cen.setUint16(o, v, true)));
    chunks.push(new Uint8Array(local.buffer), name, data);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((t, c) => t + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  const count = Object.keys(files).length;
  [[0, 0x06054b50, 4], [8, count, 2], [10, count, 2], [12, size, 4], [16, offset, 4]]
    .forEach(([o, v, n]) => (n === 4 ? end.setUint32(o, v, true) : end.setUint16(o, v, true)));
  const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

// Rows straight from a rendered table (skips columns with no heading, e.g. action buttons).
export function tableRows(table) {
  if (!table) return [];
  const heads = [...table.tHead.rows[0].cells];
  const keep = heads.map((th, i) => (th.textContent.trim() ? i : -1)).filter((i) => i >= 0);
  const cell = (td) => {
    if (!td) return "";
    const sel = td.querySelector("select");
    return (td.dataset.export ?? (sel ? sel.value : td.innerText)).replace(/\s+/g, " ").trim();
  };
  return [keep.map((i) => heads[i].textContent.trim()), ...[...table.tBodies[0].rows].map((r) => keep.map((i) => cell(r.cells[i])))];
}
