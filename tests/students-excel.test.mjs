import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { colLetter, uniqueSheetName } from "../src/lib/excel/xlsx-writer.js";
import {
  formatExcelEvent,
  formatCollegeStatus,
  buildMasterStudentsWorkbook,
} from "../src/lib/excel/students-workbook.js";

/** Minimal ZIP reader for verifying generated .xlsx archives in tests. */
function readZipEntries(buffer) {
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= buffer.length) {
    const sig = buffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buffer.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    const content = method === 8 ? inflateRawSync(raw) : raw;
    entries.set(name, content.toString("utf8"));
    offset = dataStart + compressedSize;
  }
  return entries;
}

test("colLetter converts 1-based column indices", () => {
  assert.equal(colLetter(1), "A");
  assert.equal(colLetter(7), "G");
  assert.equal(colLetter(26), "Z");
  assert.equal(colLetter(27), "AA");
});

test("uniqueSheetName sanitizes invalid characters, truncates to 31 chars, and deduplicates", () => {
  const used = new Set();
  assert.equal(uniqueSheetName("IIIT: [Test]/Name?", used), "IIIT Test Name");
  assert.equal(uniqueSheetName("IIIT: [Test]/Name?", used), "IIIT Test Name (2)");
  const longName = uniqueSheetName("A".repeat(40), used);
  assert.equal(longName.length, 31);
});

test("formatExcelEvent matches reference workbook formatting", () => {
  assert.equal(
    formatExcelEvent({ sportId: "kabaddi", eventId: "team", eventGender: "M", isReserve: false }),
    "Kabaddi"
  );
  assert.equal(
    formatExcelEvent({ sportId: "chess", eventId: "team", eventGender: "mixed", isReserve: false }),
    "Chess (Mixed)"
  );
  assert.equal(
    formatExcelEvent({ sportId: "athletics", eventId: "100m", eventGender: "M", isReserve: false }),
    "Athletics - 100 M"
  );
  assert.equal(
    formatExcelEvent({ sportId: "athletics", eventId: "long_jump", eventGender: "M", isReserve: true }),
    "Athletics - Long Jump (reserve)"
  );
  assert.equal(
    formatExcelEvent({ sportId: "athletics", eventId: "mixed_4x100m_relay", eventGender: "mixed", isReserve: true }),
    "Athletics - 4x100 M Mixed Relay (Mixed) (reserve)"
  );
});

test("formatCollegeStatus produces expected status labels", () => {
  assert.equal(
    formatCollegeStatus({
      registration: { status: "submitted" },
      payment: { amount: 10000, verificationStatus: "verified" },
      earlierList: [],
      iiitCode: "iiit-agartala",
    }),
    "Submitted, payment verified"
  );
  assert.equal(
    formatCollegeStatus({
      registration: { status: "submitted" },
      payment: { amount: 10000, verificationStatus: "pending" },
      earlierList: [],
      iiitCode: "iiit-agartala",
    }),
    "Submitted, payment awaiting verification"
  );
  assert.equal(
    formatCollegeStatus({
      registration: { status: "payment_pending" },
      payment: null,
      earlierList: [],
      iiitCode: "iiit-allahabad",
    }),
    "List submitted, payment pending"
  );
  assert.equal(
    formatCollegeStatus({
      registration: null,
      iiitCode: "iiitdm-kancheepuram",
    }),
    "Host - list in draft (not yet confirmed)"
  );
  assert.equal(
    formatCollegeStatus({
      registration: null,
      iiitCode: "iiit-kota",
    }),
    "List in draft (not yet submitted)"
  );
});

test("buildMasterStudentsWorkbook produces valid OOXML with Summary, All Students, and per-IIIT sheets", () => {
  const colleges = [
    {
      iiitCode: "iiit-bhopal",
      iiitName: "IIIT Bhopal",
      statusLabel: "Submitted, payment verified",
      staffCount: 3,
      men: [
        { rollNumber: "24U01", name: "Rohan & Co", eventsText: "Kabaddi, Chess (Mixed)" },
      ],
      women: [
        { rollNumber: "24U02", name: "Ananya <Test>", eventsText: "Badminton" },
      ],
    },
    {
      iiitCode: "iiit-agartala",
      iiitName: "IIIT Agartala",
      statusLabel: "List submitted, payment pending",
      staffCount: null,
      men: [
        { rollNumber: "23CS01", name: "Saurabh", eventsText: "Athletics - 100 M (reserve)" },
      ],
      women: [],
    },
  ];

  const buffer = buildMasterStudentsWorkbook(colleges, {
    createdAt: new Date("2026-12-08T10:00:00.000Z"),
  });
  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer.readUInt32LE(0), 0x04034b50); // ZIP signature

  const entries = readZipEntries(buffer);
  assert.ok(entries.has("[Content_Types].xml"));
  assert.ok(entries.has("_rels/.rels"));
  assert.ok(entries.has("xl/workbook.xml"));
  assert.ok(entries.has("xl/_rels/workbook.xml.rels"));
  assert.ok(entries.has("xl/styles.xml"));
  assert.ok(entries.has("xl/worksheets/sheet1.xml"));
  assert.ok(entries.has("xl/worksheets/sheet2.xml"));
  assert.ok(entries.has("xl/worksheets/sheet3.xml"));
  assert.ok(entries.has("xl/worksheets/sheet4.xml"));

  // Alphabetical sheet order: Summary, All Students, IIIT Agartala, IIIT Bhopal
  const workbookXml = entries.get("xl/workbook.xml");
  const sheetNames = [...workbookXml.matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(sheetNames, ["Summary", "All Students", "IIIT Agartala", "IIIT Bhopal"]);

  // Summary sheet checks
  const summaryXml = entries.get("xl/worksheets/sheet1.xml");
  assert.match(summaryXml, /ySplit="3" topLeftCell="A4"/);
  assert.match(summaryXml, /9th All India Inter-IIIT Sports Meet 2026 - Registered students/);
  assert.match(summaryXml, /TOTAL/);
  assert.match(summaryXml, /<c r="D6" s="4" t="n"><v>2<\/v><\/c>/); // Total men = 2
  assert.match(summaryXml, /<c r="E6" s="4" t="n"><v>1<\/v><\/c>/); // Total women = 1
  assert.match(summaryXml, /<c r="F6" s="4" t="n"><v>3<\/v><\/c>/); // Total students = 3

  // All Students sheet checks
  const allXml = entries.get("xl/worksheets/sheet2.xml");
  assert.match(allXml, /ySplit="1" topLeftCell="A2"/);
  assert.match(allXml, /<autoFilter ref="A1:F4"\/>/);
  assert.match(allXml, /s="5" t="inlineStr"><is><t>Male<\/t><\/is>/);
  assert.match(allXml, /s="6" t="inlineStr"><is><t>Female<\/t><\/is>/);
  assert.match(allXml, /Rohan &amp; Co/);
  assert.match(allXml, /Ananya &lt;Test&gt;/);

  // Per-IIIT sheet with 0 women shows WOMEN (0) and "None"
  const agartalaXml = entries.get("xl/worksheets/sheet3.xml");
  assert.match(agartalaXml, /List submitted, payment pending  \|  Men: 1  \|  Women: 0  \|  Total: 1  \|  Staff: /);
  assert.match(agartalaXml, /MEN \(1\)/);
  assert.match(agartalaXml, /WOMEN \(0\)/);
  assert.match(agartalaXml, /<t>None<\/t>/);

  // Per-IIIT sheet with staff shows Staff: 3
  const bhopalXml = entries.get("xl/worksheets/sheet4.xml");
  assert.match(bhopalXml, /Submitted, payment verified  \|  Men: 1  \|  Women: 1  \|  Total: 2  \|  Staff: 3/);
});
