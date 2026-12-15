import { eq, and, sql, inArray } from "drizzle-orm";
import { foodLabel } from "../checkin/food.js";
import { getDb } from "../../db/index.js";
import { registrations, students, studentEventParticipations, paymentTransactions } from "../../db/schema.js";
import { getSportConfig } from "../sports/config.js";
import { totalTravelling } from "../registration/contingent.js";
import { buildStudentFilterConditions, getParticipationsForStudents } from "../admin/service.js";

/**
 * Escape a field for RFC 4180 CSV
 */
export function escapeCsvField(val) {
  if (val === null || val === undefined) return "";
  const raw = String(val);
  const str = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Format an array of rows into a CSV string
 */
export function formatCsv(headers, rows) {
  const headerLine = headers.map(escapeCsvField).join(",");
  const dataLines = rows.map((row) => row.map(escapeCsvField).join(","));
  return [headerLine, ...dataLines].join("\r\n");
}

/**
 * Generate CSV for a single IIIT's submitted registration
 */
export async function generateIIITRegistrationCSV(iiitCode) {
  const db = getDb();

  const entries = await db
    .select({
      iiitName: registrations.iiitName,
      rollNumber: students.rollNumber,
      studentName: students.name,
      studentGender: students.gender,
      sportId: studentEventParticipations.sportId,
      eventId: studentEventParticipations.eventId,
      eventGender: studentEventParticipations.gender,
      isReserve: studentEventParticipations.isReserve,
      submittedAt: registrations.submittedAt,
      status: registrations.status,
      paymentMode: paymentTransactions.paymentMode,
      otherPaymentMode: paymentTransactions.otherPaymentMode,
    })
    .from(studentEventParticipations)
    .innerJoin(students, eq(studentEventParticipations.studentId, students.id))
    .innerJoin(registrations, eq(studentEventParticipations.registrationId, registrations.id))
    .leftJoin(paymentTransactions, eq(registrations.id, paymentTransactions.registrationId))
    .where(eq(registrations.iiitCode, iiitCode))
    .orderBy(students.rollNumber, studentEventParticipations.sportId);

  const headers = [
    "IIIT Name",
    "Roll Number",
    "Student Name",
    "Student Gender",
    "Sport",
    "Event / Discipline",
    "Event Category",
    "Slot Type",
    "Submission Date",
    "Registration Status",
    "Payment Mode",
    "Other Payment Mode",
  ];

  const rows = entries.map((entry) => {
    const sportConfig = getSportConfig(entry.sportId);
    const sportName = sportConfig?.name || entry.sportId;

    let eventName = entry.eventId;
    if (sportConfig?.events?.[entry.eventGender]) {
      const ev = sportConfig.events[entry.eventGender].find(
        (e) => e.id === entry.eventId
      );
      if (ev) eventName = ev.name;
    }

    return [
      entry.iiitName,
      entry.rollNumber,
      entry.studentName,
      entry.studentGender,
      sportName,
      eventName,
      entry.eventGender === "M" ? "Men" : entry.eventGender === "F" ? "Women" : "Mixed/Open",
      entry.isReserve ? "Reserve" : "Main",
      entry.submittedAt ? new Date(entry.submittedAt).toISOString() : "",
      entry.status,
      entry.paymentMode || "",
      entry.otherPaymentMode || "",
    ];
  });

  return formatCsv(headers, rows);
}

/**
 * Generate Master CSV for Admin (All or Filtered)
 */
export async function generateAdminMasterCSV(filters = {}) {
  const db = getDb();

  const conditions = [inArray(registrations.status, ["payment_pending", "submitted"])];

  if (filters.iiit) {
    conditions.push(
      sql`(${registrations.iiitCode} = ${filters.iiit} OR LOWER(${registrations.iiitName}) LIKE LOWER(${`%${filters.iiit}%`}))`
    );
  }
  if (filters.sport) {
    conditions.push(eq(studentEventParticipations.sportId, filters.sport.toLowerCase()));
  }
  if (filters.event) {
    conditions.push(eq(studentEventParticipations.eventId, filters.event.toLowerCase()));
  }
  if (filters.gender) {
    conditions.push(eq(students.gender, filters.gender.toUpperCase()));
  }
  if (filters.name) {
    conditions.push(sql`LOWER(${students.name}) LIKE LOWER(${`%${filters.name.trim()}%`})`);
  }
  if (filters.rollNumber) {
    conditions.push(sql`LOWER(${students.rollNumber}) LIKE LOWER(${`%${filters.rollNumber.trim()}%`})`);
  }

  const entries = await db
    .select({
      iiitCode: registrations.iiitCode,
      iiitName: registrations.iiitName,
      rollNumber: students.rollNumber,
      studentName: students.name,
      studentGender: students.gender,
      sportId: studentEventParticipations.sportId,
      eventId: studentEventParticipations.eventId,
      eventGender: studentEventParticipations.gender,
      isReserve: studentEventParticipations.isReserve,
      submittedAt: registrations.submittedAt,
      arrivalDate: registrations.arrivalDate,
      arrivalTime: registrations.arrivalTime,
      travelMode: registrations.travelMode,
      trainNumber: registrations.trainNumber,
      arrivalPoint: registrations.arrivalPoint,
      departureDate: registrations.departureDate,
      boysSecretaryName: registrations.boysSecretaryName,
      boysSecretaryPhone: registrations.boysSecretaryPhone,
      boysSecretaryEmail: registrations.boysSecretaryEmail,
      girlsSecretaryName: registrations.girlsSecretaryName,
      girlsSecretaryPhone: registrations.girlsSecretaryPhone,
      girlsSecretaryEmail: registrations.girlsSecretaryEmail,
      boysCount: registrations.boysCount,
      girlsCount: registrations.girlsCount,
      staffCount: registrations.staffCount,
      paymentMode: paymentTransactions.paymentMode,
      otherPaymentMode: paymentTransactions.otherPaymentMode,
    })
    .from(studentEventParticipations)
    .innerJoin(students, eq(studentEventParticipations.studentId, students.id))
    .innerJoin(registrations, eq(studentEventParticipations.registrationId, registrations.id))
    .leftJoin(paymentTransactions, eq(registrations.id, paymentTransactions.registrationId))
    .where(and(...conditions))
    .orderBy(registrations.iiitName, students.rollNumber, studentEventParticipations.sportId);

  const headers = [
    "IIIT Code",
    "IIIT Name",
    "Roll Number",
    "Student Name",
    "Gender",
    "Sport",
    "Event",
    "Event Category",
    "Slot Type",
    "Submission Date",
    "Arrival Date",
    "Arrival Time",
    "Mode of Travel",
    "Train Number",
    "Arriving At",
    "Exit Date",
    "Boys Sports Secretary",
    "Boys Secretary Phone",
    "Boys Secretary Email",
    "Girls Sports Secretary",
    "Girls Secretary Phone",
    "Girls Secretary Email",
    "No. of Boys",
    "No. of Girls",
    "Accompanying Staff",
    "Total Travelling",
    "Payment Mode",
    "Other Payment Mode",
  ];

  const rows = entries.map((entry) => {
    const sportConfig = getSportConfig(entry.sportId);
    const sportName = sportConfig?.name || entry.sportId;

    let eventName = entry.eventId;
    if (sportConfig?.events?.[entry.eventGender]) {
      const ev = sportConfig.events[entry.eventGender].find(
        (e) => e.id === entry.eventId
      );
      if (ev) eventName = ev.name;
    }

    return [
      entry.iiitCode,
      entry.iiitName,
      entry.rollNumber,
      entry.studentName,
      entry.studentGender,
      sportName,
      eventName,
      entry.eventGender === "M" ? "Men" : entry.eventGender === "F" ? "Women" : "Mixed/Open",
      entry.isReserve ? "Reserve" : "Main",
      entry.submittedAt ? new Date(entry.submittedAt).toISOString() : "",
      entry.arrivalDate || "",
      entry.arrivalTime || "",
      entry.travelMode || "",
      entry.trainNumber || "",
      entry.arrivalPoint || "",
      entry.departureDate || "",
      entry.boysSecretaryName || "",
      entry.boysSecretaryPhone || "",
      entry.boysSecretaryEmail || "",
      entry.girlsSecretaryName || "",
      entry.girlsSecretaryPhone || "",
      entry.girlsSecretaryEmail || "",
      entry.boysCount ?? "",
      entry.girlsCount ?? "",
      entry.staffCount ?? "",
      entry.staffCount == null ? "" : totalTravelling(entry.boysCount, entry.girlsCount, entry.staffCount),
      entry.paymentMode || "",
      entry.otherPaymentMode || "",
    ];
  });

  return formatCsv(headers, rows);
}

function describeEntry(entry) {
  const sportConfig = getSportConfig(entry.sportId);
  const sportName = sportConfig?.name || entry.sportId;
  const ev = sportConfig?.events?.[entry.eventGender]?.find((e) => e.id === entry.eventId);
  const label = ev ? `${sportName} - ${ev.name}` : sportName;
  const category = entry.eventGender === "M" ? "Men" : entry.eventGender === "F" ? "Women" : "Mixed/Open";
  return `${label} (${category}${entry.isReserve ? ", Reserve" : ""})`;
}

/**
 * Generate the unique-students CSV for Admin: one row per student per IIIT.
 */
export async function generateAdminStudentsCSV(filters = {}) {
  const db = getDb();

  const studentRows = await db
    .select({
      id: students.id,
      iiitCode: registrations.iiitCode,
      iiitName: registrations.iiitName,
      rollNumber: students.rollNumber,
      studentName: students.name,
      studentGender: students.gender,
      checkedIn: students.checkedIn,
      checkedInAt: students.checkedInAt,
      foodPreference: students.foodPreference,
      submittedAt: registrations.submittedAt,
      arrivalDate: registrations.arrivalDate,
      arrivalTime: registrations.arrivalTime,
      travelMode: registrations.travelMode,
      trainNumber: registrations.trainNumber,
      arrivalPoint: registrations.arrivalPoint,
      departureDate: registrations.departureDate,
    })
    .from(students)
    .innerJoin(registrations, eq(students.registrationId, registrations.id))
    .where(and(...buildStudentFilterConditions(filters)))
    .orderBy(registrations.iiitName, students.rollNumber);

  const participations = await getParticipationsForStudents(studentRows.map((row) => row.id));
  const byStudent = new Map();
  for (const p of participations) {
    if (!byStudent.has(p.studentId)) byStudent.set(p.studentId, []);
    byStudent.get(p.studentId).push(p);
  }

  const headers = [
    "IIIT Code",
    "IIIT Name",
    "Roll Number",
    "Student Name",
    "Gender",
    "Checked In",
    "Checked In At",
    "Meal",
    "No. of Events",
    "Events",
    "Submission Date",
    "Arrival Date",
    "Arrival Time",
    "Mode of Travel",
    "Train Number",
    "Arriving At",
    "Exit Date",
  ];

  const rows = studentRows.map((student) => {
    const entries = byStudent.get(student.id) || [];
    return [
      student.iiitCode,
      student.iiitName,
      student.rollNumber,
      student.studentName,
      student.studentGender,
      student.checkedIn ? "Yes" : "No",
      student.checkedInAt ? new Date(student.checkedInAt).toISOString() : "",
      foodLabel(student.foodPreference),
      entries.length,
      entries.map(describeEntry).join("; "),
      student.submittedAt ? new Date(student.submittedAt).toISOString() : "",
      student.arrivalDate || "",
      student.arrivalTime || "",
      student.travelMode || "",
      student.trainNumber || "",
      student.arrivalPoint || "",
      student.departureDate || "",
    ];
  });

  return formatCsv(headers, rows);
}
