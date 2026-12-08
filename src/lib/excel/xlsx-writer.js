import { crc32, deflateRawSync } from "node:zlib";

/**
 * Minimal, zero-dependency OOXML (.xlsx) workbook writer.
 *
 * Produces a standard ZIP-deflated SpreadsheetML archive using inline strings
 * (so Excel never interprets cell text as formulas) and a fixed stylesheet
 * matching the Inter-IIIT Sports Meet master student workbook format.
 */

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Style indices into STYLES_XML cellXfs. */
export const STYLE = {
  DEFAULT: 0,
  TITLE: 1,         // Bold 14pt
  HEADER: 2,        // Bold white on #1F4D3A, thin gray border, v-center
  CELL: 3,          // Regular 11pt, thin gray border
  TOTAL: 4,         // Bold 11pt, thin gray border
  MALE_CELL: 5,     // Regular 11pt on #DCE9F7, thin gray border
  FEMALE_CELL: 6,   // Regular 11pt on #F9E0EA, thin gray border
  MEN_BANNER: 7,    // Bold 12pt on #DCE9F7, no border
  MEN_FILL: 8,      // Regular 11pt on #DCE9F7, no border
  WOMEN_BANNER: 9,  // Bold 12pt on #F9E0EA, no border
  WOMEN_FILL: 10,   // Regular 11pt on #F9E0EA, no border
};

const STYLES_XML = `${XML_HEADER}
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="5">
    <font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>
    <font><b/><sz val="14"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="00FFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="12"/><name val="Calibri"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="001F4D3A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="00DCE9F7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="00F9E0EA"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="00C8C8C8"/></left>
      <right style="thin"><color rgb="00C8C8C8"/></right>
      <top style="thin"><color rgb="00C8C8C8"/></top>
      <bottom style="thin"><color rgb="00C8C8C8"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="11">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1"/>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;

function escapeXml(value) {
  return String(value)
    // Strip XML 1.0 illegal control characters
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Convert 1-based column number to Excel letters (1 -> A, 27 -> AA). */
export function colLetter(colNum) {
  let n = colNum;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/**
 * Sanitize and deduplicate worksheet tab names to satisfy Excel's rules:
 * max 31 chars, no \ / ? * [ ] :, no leading/trailing apostrophe, unique case-insensitively.
 */
export function uniqueSheetName(rawName, usedNames) {
  const cleaned = String(rawName || "Sheet")
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/^'+|'+$/g, "")
    .replace(/\s+/g, " ")
    .trim() || "Sheet";

  let candidate = cleaned.slice(0, 31).trim() || "Sheet";
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const tag = ` (${suffix})`;
    candidate = `${cleaned.slice(0, 31 - tag.length).trim()}${tag}`;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function renderCell(rowNum, colNum, cell) {
  if (cell === undefined) return "";
  const ref = `${colLetter(colNum)}${rowNum}`;
  const isObj = cell !== null && typeof cell === "object";
  const value = isObj ? cell.v : cell;
  const style = isObj && cell.s !== undefined ? cell.s : STYLE.DEFAULT;
  const sAttr = style ? ` s="${style}"` : "";

  if (value === null || value === undefined || value === "") {
    return style ? `<c r="${ref}"${sAttr}/>` : "";
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return `<c r="${ref}"${sAttr} t="n"><v>${value}</v></c>`;
  }
  const text = String(value);
  const escaped = escapeXml(text);
  const preserve = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : "";
  return `<c r="${ref}"${sAttr} t="inlineStr"><is><t${preserve}>${escaped}</t></is></c>`;
}

function renderSheetXml(sheet) {
  const parts = [
    XML_HEADER,
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    "<sheetViews>",
  ];

  if (sheet.freezeRows > 0) {
    const topLeft = `A${sheet.freezeRows + 1}`;
    parts.push(
      `<sheetView workbookViewId="0"${sheet.tabSelected ? ' tabSelected="1"' : ""}>` +
      `<pane ySplit="${sheet.freezeRows}" topLeftCell="${topLeft}" activePane="bottomLeft" state="frozen"/>` +
      `<selection pane="bottomLeft" activeCell="A1" sqref="A1"/>` +
      "</sheetView>"
    );
  } else {
    parts.push(
      `<sheetView workbookViewId="0"${sheet.tabSelected ? ' tabSelected="1"' : ""}>` +
      '<selection activeCell="A1" sqref="A1"/>' +
      "</sheetView>"
    );
  }
  parts.push("</sheetViews>");

  if (Array.isArray(sheet.colWidths) && sheet.colWidths.length > 0) {
    parts.push("<cols>");
    sheet.colWidths.forEach((width, index) => {
      const col = index + 1;
      parts.push(`<col min="${col}" max="${col}" width="${width}" customWidth="1"/>`);
    });
    parts.push("</cols>");
  }

  parts.push("<sheetData>");
  for (const row of sheet.rows) {
    if (!row || !row.cells || row.cells.length === 0) continue;
    const cellXml = row.cells
      .map((cell, idx) => renderCell(row.r, idx + 1, cell))
      .filter(Boolean)
      .join("");
    if (cellXml) {
      parts.push(`<row r="${row.r}">${cellXml}</row>`);
    }
  }
  parts.push("</sheetData>");

  if (sheet.autoFilterRef) {
    parts.push(`<autoFilter ref="${escapeXml(sheet.autoFilterRef)}"/>`);
  }

  parts.push("</worksheet>");
  return parts.join("");
}

function dosDateTime(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function buildZip(files, now = new Date()) {
  const stamp = dosDateTime(now);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const rawBuf = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, "utf8");
    const compressedBuf = deflateRawSync(rawBuf);
    const checksum = crc32(rawBuf) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressedBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8 filename
    central.writeUInt16LE(8, 10); // deflate
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressedBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    localParts.push(local, nameBuf, compressedBuf);
    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressedBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

/**
 * Build a complete .xlsx Buffer from an array of sheet definitions:
 * [{ name, colWidths, freezeRows, autoFilterRef, rows: [{ r, cells }] }]
 */
export function buildXlsxBuffer(rawSheets, { createdAt = new Date() } = {}) {
  if (!Array.isArray(rawSheets) || rawSheets.length === 0) {
    throw new Error("Workbook must contain at least one worksheet");
  }

  const usedNames = new Set();
  const sheets = rawSheets.map((sheet, index) => ({
    ...sheet,
    id: index + 1,
    name: uniqueSheetName(sheet.name, usedNames),
    tabSelected: index === 0,
  }));

  const isoNow = createdAt.toISOString();

  const contentTypesXml = `${XML_HEADER}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
  ${sheets.map((s) => `<Override PartName="/xl/worksheets/sheet${s.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("\n  ")}
</Types>`;

  const rootRelsXml = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const workbookXml = `${XML_HEADER}
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets.map((s) => `<sheet name="${escapeXml(s.name)}" sheetId="${s.id}" r:id="rId${s.id}"/>`).join("\n    ")}
  </sheets>
</workbook>`;

  const workbookRelsXml = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((s) => `<Relationship Id="rId${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`).join("\n  ")}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const coreXml = `${XML_HEADER}
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:creator>Inter-IIIT Sports Meet Admin</dc:creator>
  <dc:title>9th All India Inter-IIIT Sports Meet 2026 - Registered Students</dc:title>
  <dcterms:created xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:modified>
</cp:coreProperties>`;

  const appXml = `${XML_HEADER}
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Inter-IIIT Sports Meet</Application>
</Properties>`;

  const files = [
    { name: "[Content_Types].xml", data: contentTypesXml },
    { name: "_rels/.rels", data: rootRelsXml },
    { name: "docProps/core.xml", data: coreXml },
    { name: "docProps/app.xml", data: appXml },
    { name: "xl/workbook.xml", data: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", data: workbookRelsXml },
    { name: "xl/styles.xml", data: STYLES_XML },
    ...sheets.map((s) => ({
      name: `xl/worksheets/sheet${s.id}.xml`,
      data: renderSheetXml(s),
    })),
  ];

  return buildZip(files, createdAt);
}
