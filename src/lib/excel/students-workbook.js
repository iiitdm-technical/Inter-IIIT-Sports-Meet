import { eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  users,
  registrations,
  registrationDrafts,
  students,
  studentEventParticipations,
  paymentTransactions,
  earlierPayments,
} from "../../db/schema.js";
import { getSportConfig } from "../sports/config.js";
import { buildSubmissionPayload } from "../registration/client-utils.js";
import { STYLE, buildXlsxBuffer } from "./xlsx-writer.js";

const HOST_IIIT_CODE = "iiitdm-kancheepuram";
const SUMMARY_TITLE = "9th All India Inter-IIIT Sports Meet 2026 - Registered students";

function compareStrings(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}

/**
 * Formats a single student participation entry to match the master workbook:
 *  - Team sport: "Kabaddi", "Chess (Mixed)"
 *  - Individual sport: "Athletics - 100 M", "Athletics - Long Jump (reserve)",
 *    "Aquatics - 4x50 M Mixed Medley Relay (Mixed) (reserve)"
 */
export function formatExcelEvent(entry) {
  const sportConfig = getSportConfig(entry.sportId);
  const sportName = sportConfig?.name || entry.sportId;

  let label = sportName;
  if (entry.eventId && entry.eventId !== "team") {
    let eventName = entry.eventId;
    const byGender = sportConfig?.events?.[entry.eventGender];
    const matched = byGender?.find((e) => e.id === entry.eventId)
      || Object.values(sportConfig?.events || {}).flat().find((e) => e.id === entry.eventId);
    if (matched?.name) eventName = matched.name;
    label = `${sportName} - ${eventName}`;
  }

  if (String(entry.eventGender || "").toLowerCase() === "mixed") {
    label += " (Mixed)";
  }
  if (entry.isReserve) {
    label += " (reserve)";
  }
  return label;
}

export function formatCollegeStatus({ registration, payment, earlierList = [], iiitCode }) {
  if (registration) {
    if (registration.status === "submitted") {
      const hasPendingCurrent = Boolean(
        payment && Number(payment.amount) > 0 && payment.verificationStatus !== "verified"
      );
      const hasPendingEarlier = earlierList.some((item) => item.verificationStatus !== "verified");
      if (!hasPendingCurrent && !hasPendingEarlier) {
        return "Submitted, payment verified";
      }
      return "Submitted, payment awaiting verification";
    }
    return "List submitted, payment pending";
  }

  if (iiitCode === HOST_IIIT_CODE) {
    return "Host - list in draft (not yet confirmed)";
  }
  return "List in draft (not yet submitted)";
}

function parseDraftStaffCount(contactDetails) {
  if (!contactDetails || contactDetails.staffCount === "" || contactDetails.staffCount == null) {
    return null;
  }
  const n = Number(contactDetails.staffCount);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * Pure builder: turns structured college data into the master .xlsx Buffer.
 *
 * Each college item:
 * {
 *   iiitCode: string,
 *   iiitName: string,
 *   statusLabel: string,
 *   staffCount: number | null,
 *   men: [{ rollNumber, name, eventsText }],
 *   women: [{ rollNumber, name, eventsText }],
 * }
 */
export function buildMasterStudentsWorkbook(colleges, { createdAt = new Date() } = {}) {
  const sortedColleges = [...colleges].sort((a, b) => compareStrings(a.iiitName, b.iiitName));

  // 1. Summary sheet
  const summaryRows = [
    { r: 1, cells: [{ v: SUMMARY_TITLE, s: STYLE.TITLE }] },
    {
      r: 3,
      cells: [
        "S.No",
        "College",
        "Status",
        "Men",
        "Women",
        "Total students",
        "Accompanying staff",
      ].map((v) => ({ v, s: STYLE.HEADER })),
    },
  ];

  let totalMen = 0;
  let totalWomen = 0;

  sortedColleges.forEach((college, idx) => {
    const menCount = college.men.length;
    const womenCount = college.women.length;
    const totalCount = menCount + womenCount;
    totalMen += menCount;
    totalWomen += womenCount;

    summaryRows.push({
      r: idx + 4,
      cells: [
        { v: idx + 1, s: STYLE.CELL },
        { v: college.iiitName, s: STYLE.CELL },
        { v: college.statusLabel, s: STYLE.CELL },
        { v: menCount, s: STYLE.CELL },
        { v: womenCount, s: STYLE.CELL },
        { v: totalCount, s: STYLE.CELL },
        { v: college.staffCount != null ? college.staffCount : "", s: STYLE.CELL },
      ],
    });
  });

  summaryRows.push({
    r: sortedColleges.length + 4,
    cells: [
      { v: "", s: STYLE.TOTAL },
      { v: "TOTAL", s: STYLE.TOTAL },
      { v: "", s: STYLE.TOTAL },
      { v: totalMen, s: STYLE.TOTAL },
      { v: totalWomen, s: STYLE.TOTAL },
      { v: totalMen + totalWomen, s: STYLE.TOTAL },
      { v: "", s: STYLE.TOTAL },
    ],
  });

  const summarySheet = {
    name: "Summary",
    freezeRows: 3,
    colWidths: [6, 26, 40, 8, 8, 14, 18],
    rows: summaryRows,
  };

  // 2. All Students sheet
  const allStudentsRows = [
    {
      r: 1,
      cells: ["S.No", "College", "Gender", "Roll number", "Name", "Events"].map((v) => ({
        v,
        s: STYLE.HEADER,
      })),
    },
  ];

  let serial = 0;
  for (const college of sortedColleges) {
    for (const student of college.men) {
      serial += 1;
      allStudentsRows.push({
        r: serial + 1,
        cells: [
          { v: serial, s: STYLE.CELL },
          { v: college.iiitName, s: STYLE.CELL },
          { v: "Male", s: STYLE.MALE_CELL },
          { v: student.rollNumber, s: STYLE.CELL },
          { v: student.name, s: STYLE.CELL },
          { v: student.eventsText, s: STYLE.CELL },
        ],
      });
    }
    for (const student of college.women) {
      serial += 1;
      allStudentsRows.push({
        r: serial + 1,
        cells: [
          { v: serial, s: STYLE.CELL },
          { v: college.iiitName, s: STYLE.CELL },
          { v: "Female", s: STYLE.FEMALE_CELL },
          { v: student.rollNumber, s: STYLE.CELL },
          { v: student.name, s: STYLE.CELL },
          { v: student.eventsText, s: STYLE.CELL },
        ],
      });
    }
  }

  const allStudentsSheet = {
    name: "All Students",
    freezeRows: 1,
    colWidths: [7, 24, 9, 16, 30, 90],
    autoFilterRef: `A1:F${serial + 1}`,
    rows: allStudentsRows,
  };

  // 3. Per-IIIT sheets
  const collegeSheets = sortedColleges.map((college) => {
    const menCount = college.men.length;
    const womenCount = college.women.length;
    const totalCount = menCount + womenCount;
    const staffText = college.staffCount != null ? String(college.staffCount) : "";
    const subtitle = `${college.statusLabel}  |  Men: ${menCount}  |  Women: ${womenCount}  |  Total: ${totalCount}  |  Staff: ${staffText}`;

    const rows = [
      { r: 1, cells: [{ v: college.iiitName, s: STYLE.TITLE }] },
      { r: 2, cells: [{ v: subtitle, s: STYLE.DEFAULT }] },
      {
        r: 4,
        cells: [
          { v: `MEN (${menCount})`, s: STYLE.MEN_BANNER },
          { v: "", s: STYLE.MEN_FILL },
          { v: "", s: STYLE.MEN_FILL },
          { v: "", s: STYLE.MEN_FILL },
        ],
      },
      {
        r: 5,
        cells: ["S.No", "Roll number", "Name", "Events"].map((v) => ({ v, s: STYLE.HEADER })),
      },
    ];

    let nextRow = 6;
    if (menCount === 0) {
      rows.push({ r: nextRow, cells: [{ v: "None", s: STYLE.DEFAULT }] });
      nextRow += 1;
    } else {
      college.men.forEach((student, idx) => {
        rows.push({
          r: nextRow,
          cells: [
            { v: idx + 1, s: STYLE.CELL },
            { v: student.rollNumber, s: STYLE.CELL },
            { v: student.name, s: STYLE.CELL },
            { v: student.eventsText, s: STYLE.CELL },
          ],
        });
        nextRow += 1;
      });
    }

    // Blank separator row before WOMEN section
    nextRow += 1;

    rows.push({
      r: nextRow,
      cells: [
        { v: `WOMEN (${womenCount})`, s: STYLE.WOMEN_BANNER },
        { v: "", s: STYLE.WOMEN_FILL },
        { v: "", s: STYLE.WOMEN_FILL },
        { v: "", s: STYLE.WOMEN_FILL },
      ],
    });
    nextRow += 1;

    rows.push({
      r: nextRow,
      cells: ["S.No", "Roll number", "Name", "Events"].map((v) => ({ v, s: STYLE.HEADER })),
    });
    nextRow += 1;

    if (womenCount === 0) {
      rows.push({ r: nextRow, cells: [{ v: "None", s: STYLE.DEFAULT }] });
    } else {
      college.women.forEach((student, idx) => {
        rows.push({
          r: nextRow,
          cells: [
            { v: idx + 1, s: STYLE.CELL },
            { v: student.rollNumber, s: STYLE.CELL },
            { v: student.name, s: STYLE.CELL },
            { v: student.eventsText, s: STYLE.CELL },
          ],
        });
        nextRow += 1;
      });
    }

    return {
      name: college.iiitName,
      freezeRows: 0,
      colWidths: [7, 16, 30, 90],
      rows,
    };
  });

  return buildXlsxBuffer([summarySheet, allStudentsSheet, ...collegeSheets], { createdAt });
}

/**
 * Queries the database for all IIITs with submitted rosters or active non-empty
 * drafts and builds the master students Excel workbook.
 */
export async function generateAdminStudentsMasterExcel() {
  const db = getDb();

  const [iiitUsers, lockedRegistrations, paymentRows, earlierRows, draftRows] = await Promise.all([
    db
      .select({ iiitCode: users.iiitCode, iiitName: users.iiitName })
      .from(users)
      .where(eq(users.role, "iiit"))
      .orderBy(users.iiitName),
    db
      .select({
        id: registrations.id,
        iiitCode: registrations.iiitCode,
        iiitName: registrations.iiitName,
        status: registrations.status,
        staffCount: registrations.staffCount,
      })
      .from(registrations)
      .where(inArray(registrations.status, ["payment_pending", "submitted"])),
    db
      .select({
        registrationId: paymentTransactions.registrationId,
        amount: paymentTransactions.amount,
        verificationStatus: paymentTransactions.verificationStatus,
      })
      .from(paymentTransactions),
    db
      .select({
        iiitCode: earlierPayments.iiitCode,
        verificationStatus: earlierPayments.verificationStatus,
      })
      .from(earlierPayments),
    db
      .select({
        iiitCode: registrationDrafts.iiitCode,
        contactDetails: registrationDrafts.contactDetails,
        slotsMap: registrationDrafts.slotsMap,
      })
      .from(registrationDrafts),
  ]);

  const regIds = lockedRegistrations.map((r) => r.id);
  const [studentRows, participationRows] = regIds.length > 0
    ? await Promise.all([
        db
          .select({
            id: students.id,
            registrationId: students.registrationId,
            rollNumber: students.rollNumber,
            name: students.name,
            gender: students.gender,
          })
          .from(students)
          .where(inArray(students.registrationId, regIds)),
        db
          .select({
            studentId: studentEventParticipations.studentId,
            sportId: studentEventParticipations.sportId,
            eventId: studentEventParticipations.eventId,
            eventGender: studentEventParticipations.gender,
            isReserve: studentEventParticipations.isReserve,
          })
          .from(studentEventParticipations)
          .where(inArray(studentEventParticipations.registrationId, regIds))
          .orderBy(studentEventParticipations.id),
      ])
    : [[], []];

  const regByCode = new Map(lockedRegistrations.map((r) => [r.iiitCode, r]));
  const paymentByRegId = new Map(paymentRows.map((p) => [p.registrationId, p]));
  const earlierByCode = new Map();
  for (const row of earlierRows) {
    if (!earlierByCode.has(row.iiitCode)) earlierByCode.set(row.iiitCode, []);
    earlierByCode.get(row.iiitCode).push(row);
  }
  const draftByCode = new Map(draftRows.map((d) => [d.iiitCode, d]));

  const studentsByRegId = new Map();
  for (const s of studentRows) {
    if (!studentsByRegId.has(s.registrationId)) studentsByRegId.set(s.registrationId, []);
    studentsByRegId.get(s.registrationId).push(s);
  }

  const eventsByStudentId = new Map();
  for (const p of participationRows) {
    if (!eventsByStudentId.has(p.studentId)) eventsByStudentId.set(p.studentId, []);
    eventsByStudentId.get(p.studentId).push(formatExcelEvent(p));
  }

  const colleges = [];

  for (const account of iiitUsers) {
    const { iiitCode, iiitName } = account;
    if (!iiitCode || !iiitName) continue;

    const reg = regByCode.get(iiitCode);
    if (reg) {
      const regStudents = studentsByRegId.get(reg.id) || [];
      const men = [];
      const women = [];

      for (const s of regStudents) {
        const entry = {
          rollNumber: s.rollNumber,
          name: s.name,
          eventsText: (eventsByStudentId.get(s.id) || []).join(", "),
        };
        if (s.gender === "F") women.push(entry);
        else men.push(entry);
      }

      men.sort((a, b) => compareStrings(a.rollNumber, b.rollNumber));
      women.sort((a, b) => compareStrings(a.rollNumber, b.rollNumber));

      colleges.push({
        iiitCode,
        iiitName: reg.iiitName || iiitName,
        statusLabel: formatCollegeStatus({
          registration: reg,
          payment: paymentByRegId.get(reg.id) || null,
          earlierList: earlierByCode.get(iiitCode) || [],
          iiitCode,
        }),
        staffCount: reg.staffCount ?? null,
        men,
        women,
      });
      continue;
    }

    // Include IIITs with an active non-empty draft (e.g., host IIIT before confirmation)
    const draft = draftByCode.get(iiitCode);
    if (draft?.slotsMap && typeof draft.slotsMap === "object") {
      const payload = buildSubmissionPayload(draft.contactDetails || {}, draft.slotsMap);
      if (payload.students.length === 0) continue;

      const eventsByRoll = new Map();
      for (const e of payload.entries) {
        if (!eventsByRoll.has(e.rollNumber)) eventsByRoll.set(e.rollNumber, []);
        eventsByRoll.get(e.rollNumber).push(
          formatExcelEvent({
            sportId: e.sportId,
            eventId: e.eventId,
            eventGender: e.gender,
            isReserve: e.isReserve,
          })
        );
      }

      const men = [];
      const women = [];
      for (const s of payload.students) {
        const entry = {
          rollNumber: s.rollNumber,
          name: s.name || "",
          eventsText: (eventsByRoll.get(s.rollNumber) || []).join(", "),
        };
        if (s.gender === "F") women.push(entry);
        else men.push(entry);
      }

      men.sort((a, b) => compareStrings(a.rollNumber, b.rollNumber));
      women.sort((a, b) => compareStrings(a.rollNumber, b.rollNumber));

      colleges.push({
        iiitCode,
        iiitName,
        statusLabel: formatCollegeStatus({ registration: null, iiitCode }),
        staffCount: parseDraftStaffCount(draft.contactDetails),
        men,
        women,
      });
    }
  }

  const now = new Date();
  const dateStamp = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  const buffer = buildMasterStudentsWorkbook(colleges, { createdAt: now });
  const filename = `Inter-IIIT-Students-${dateStamp}.xlsx`;

  return { buffer, filename };
}
