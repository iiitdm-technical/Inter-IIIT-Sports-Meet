import { eq, and, desc, gte, sql, count, inArray } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { users, registrations, registrationDrafts, students, studentEventParticipations, paymentTransactions, earlierPayments } from "../../db/schema.js";
import { describeEarlierPayment, earlierPaymentFrom, listEarlierPayments } from "../registration/earlier-payments.js";
import { getSlotKey } from "../registration/client-utils.js";
import { deleteProof, listProofs } from "../storage/index.js";
import { getStorageSummary } from "../storage/usage.js";
import { buildRosterOccupancy, validateMemberEdit, validateMemberRemoval, validateNewMember } from "./member-edit.js";

function affectedRows(result) {
  return Number(result?.[0]?.affectedRows ?? result?.affectedRows ?? 0);
}

export async function getAdminAccounts() {
  return getDb().select({
    id: users.id,
    username: users.username,
    email: users.email,
    displayName: users.displayName,
    createdAt: users.createdAt,
  }).from(users).where(eq(users.role, "admin")).orderBy(users.username);
}

/**
 * Minimal list of submitted IIITs for the Check-in institute filter dropdown.
 * Exposes no contact details, payment information, or receipts.
 */
export async function getCheckInInstitutes() {
  const db = getDb();
  return db
    .select({
      iiitCode: registrations.iiitCode,
      iiitName: registrations.iiitName,
      totalStudentsCount: registrations.totalStudentsCount,
      isSubmitted: sql`true`.mapWith(() => true),
    })
    .from(registrations)
    .where(inArray(registrations.status, ["payment_pending", "submitted"]))
    .orderBy(registrations.iiitName);
}

/**
 * Get list of all IIIT registrations with submission status, counts, and payment info
 */
export async function getAdminRegistrationsOverview() {
  const db = getDb();

  const results = await db
    .select({
      id: registrations.id,
      iiitCode: users.iiitCode,
      iiitName: users.iiitName,
      isSubmitted: sql`CASE WHEN ${registrations.id} IS NOT NULL THEN true ELSE false END`
        .mapWith((value) => Boolean(value)),
      submittedAt: registrations.submittedAt,
      submittedBy: registrations.submittedBy,
      contactName: registrations.contactName,
      contactEmail: registrations.contactEmail,
      contactPhone: registrations.contactPhone,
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
      notes: registrations.notes,
      totalStudentsCount: sql`COALESCE(${registrations.totalStudentsCount}, 0)`,
      status: registrations.status,
      updatedAt: registrations.updatedAt,
      // Payment data
      paymentAmount: paymentTransactions.amount,
      paymentTransactionId: paymentTransactions.transactionId,
      paymentTransactionDate: paymentTransactions.transactionDate,
      paymentBankName: paymentTransactions.bankName,
      paymentMode: paymentTransactions.paymentMode,
      otherPaymentMode: paymentTransactions.otherPaymentMode,
      paymentProofPathname: paymentTransactions.proofPathname,
      paymentProofFileName: paymentTransactions.proofFileName,
      paymentVerificationStatus: paymentTransactions.verificationStatus,
      paymentVerifiedAt: paymentTransactions.verifiedAt,
      paymentVerifiedBy: paymentTransactions.verifiedBy,
      paymentTotalFee: paymentTransactions.totalFee,
      paymentCreditAmount: paymentTransactions.creditAmount,
    })
    .from(users)
    .leftJoin(registrations, eq(users.iiitCode, registrations.iiitCode))
    .leftJoin(paymentTransactions, eq(registrations.id, paymentTransactions.registrationId))
    .where(eq(users.role, "iiit"))
    .orderBy(users.iiitName);

  const earlier = await db.select().from(earlierPayments).orderBy(earlierPayments.id);
  return results.map((row) => {
    const mine = earlier.filter((item) => item.iiitCode === row.iiitCode);
    return { ...row, earlierPayments: mine.map(describeEarlierPayment), paidEarlier: mine.reduce((sum, item) => sum + item.amount, 0) };
  });
}

/**
 * Marks every pending payment from this IIIT as verified: the current payment
 * and any made before the roster was reopened. The admin only confirms.
 */
export async function verifyPayment(iiitCode, adminUsername) {
  const db = getDb();
  const [registration] = await db.select({ id: registrations.id, status: registrations.status })
    .from(registrations).where(eq(registrations.iiitCode, iiitCode)).limit(1);
  const [payment] = registration?.status === "submitted"
    ? await db.select().from(paymentTransactions).where(eq(paymentTransactions.registrationId, registration.id)).limit(1)
    : [];
  const earlier = await listEarlierPayments(db, iiitCode);

  const pendingCurrent = payment && payment.verificationStatus !== "verified" ? payment : null;
  const pendingEarlier = earlier.filter((row) => row.verificationStatus !== "verified");
  if (!pendingCurrent && pendingEarlier.length === 0) {
    const error = new Error(payment || earlier.length ? "Every payment from this IIIT is already verified" : "Payment proof has not been submitted for this IIIT");
    error.statusCode = 409;
    throw error;
  }

  const verifiedAt = new Date();
  const set = { verificationStatus: "verified", verifiedAt, verifiedBy: adminUsername };
  await db.transaction(async (tx) => {
    let changed = 0;
    if (pendingCurrent) {
      changed += affectedRows(await tx.update(paymentTransactions).set(set)
        .where(and(eq(paymentTransactions.id, pendingCurrent.id), eq(paymentTransactions.verificationStatus, "pending"))));
    }
    if (pendingEarlier.length) {
      changed += affectedRows(await tx.update(earlierPayments).set(set)
        .where(and(eq(earlierPayments.iiitCode, iiitCode), eq(earlierPayments.verificationStatus, "pending"))));
    }
    if (changed === 0) {
      const error = new Error("Payment verification changed; refresh and try again");
      error.statusCode = 409;
      throw error;
    }
  });
  return { verificationStatus: "verified", verifiedAt, verifiedBy: adminUsername };
}

/**
 * Server-side filtered query for submitted student event entries
 */
export async function getAdminFilteredEntries({
  iiit,
  sport,
  event,
  gender,
  rollNumber,
  name,
  page = 1,
  limit = 50,
} = {}) {
  const db = getDb();

  const conditions = [inArray(registrations.status, ["payment_pending", "submitted"])];

  if (iiit) {
    conditions.push(
      sql`(${registrations.iiitCode} = ${iiit} OR LOWER(${registrations.iiitName}) LIKE LOWER(${`%${iiit}%`}))`
    );
  }

  if (sport) {
    conditions.push(eq(studentEventParticipations.sportId, sport.toLowerCase()));
  }

  if (event) {
    conditions.push(eq(studentEventParticipations.eventId, event.toLowerCase()));
  }

  if (gender) {
    conditions.push(eq(students.gender, gender.toUpperCase()));
  }

  if (rollNumber) {
    conditions.push(sql`LOWER(${students.rollNumber}) LIKE LOWER(${`%${rollNumber.trim()}%`})`);
  }

  if (name) {
    conditions.push(sql`LOWER(${students.name}) LIKE LOWER(${`%${name.trim()}%`})`);
  }

  page = Number.isSafeInteger(page) ? Math.max(1, page) : 1;
  limit = Number.isSafeInteger(limit) ? Math.min(100, Math.max(1, limit)) : 50;
  const offset = Math.max(0, (page - 1) * limit);

  // Total count query
  const countResult = await db
    .select({ count: count() })
    .from(studentEventParticipations)
    .innerJoin(students, eq(studentEventParticipations.studentId, students.id))
    .innerJoin(registrations, eq(studentEventParticipations.registrationId, registrations.id))
    .where(and(...conditions));

  const total = Number(countResult[0]?.count || 0);

  // Data query
  const rows = await db
    .select({
      id: studentEventParticipations.id,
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
    })
    .from(studentEventParticipations)
    .innerJoin(students, eq(studentEventParticipations.studentId, students.id))
    .innerJoin(registrations, eq(studentEventParticipations.registrationId, registrations.id))
    .where(and(...conditions))
    .orderBy(registrations.iiitName, students.rollNumber, studentEventParticipations.sportId)
    .limit(limit)
    .offset(offset);

  return {
    rows,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit) || 1,
  };
}

/**
 * Filters for the unique-students view. Each student row is already unique per
 * (IIIT, roll number); sport and event match students with at least one such entry.
 */
export function buildStudentFilterConditions({ iiit, sport, event, gender, rollNumber, name, q, checkedIn } = {}) {
  const conditions = [inArray(registrations.status, ["payment_pending", "submitted"])];

  if (iiit) {
    conditions.push(
      sql`(${registrations.iiitCode} = ${iiit} OR LOWER(${registrations.iiitName}) LIKE LOWER(${`%${iiit}%`}))`
    );
  }
  if (sport || event) {
    const participationFilters = [eq(studentEventParticipations.studentId, students.id)];
    if (sport) participationFilters.push(eq(studentEventParticipations.sportId, sport.toLowerCase()));
    if (event) participationFilters.push(eq(studentEventParticipations.eventId, event.toLowerCase()));
    conditions.push(sql`EXISTS (SELECT 1 FROM ${studentEventParticipations} WHERE ${and(...participationFilters)})`);
  }
  if (gender) {
    conditions.push(eq(students.gender, gender.toUpperCase()));
  }
  if (rollNumber) {
    conditions.push(sql`LOWER(${students.rollNumber}) LIKE LOWER(${`%${rollNumber.trim()}%`})`);
  }
  if (name) {
    conditions.push(sql`LOWER(${students.name}) LIKE LOWER(${`%${name.trim()}%`})`);
  }
  if (q && q.trim()) {
    const pattern = `%${q.trim()}%`;
    conditions.push(
      sql`(LOWER(${students.name}) LIKE LOWER(${pattern}) OR LOWER(${students.rollNumber}) LIKE LOWER(${pattern}))`
    );
  }
  if (checkedIn === "true" || checkedIn === true) {
    conditions.push(eq(students.checkedIn, true));
  } else if (checkedIn === "false" || checkedIn === false) {
    conditions.push(eq(students.checkedIn, false));
  }
  return conditions;
}

/** Every event entry for the given students, ordered for display. */
export async function getParticipationsForStudents(studentIds) {
  if (studentIds.length === 0) return [];
  return getDb()
    .select({
      studentId: studentEventParticipations.studentId,
      sportId: studentEventParticipations.sportId,
      eventId: studentEventParticipations.eventId,
      eventGender: studentEventParticipations.gender,
      isReserve: studentEventParticipations.isReserve,
    })
    .from(studentEventParticipations)
    .where(inArray(studentEventParticipations.studentId, studentIds))
    .orderBy(studentEventParticipations.sportId, studentEventParticipations.eventId);
}

/**
 * One row per attending student (per IIIT), with the events they are entered in.
 */
export async function getAdminFilteredStudents({ page = 1, limit = 50, sort, ...filters } = {}) {
  const db = getDb();
  const where = and(...buildStudentFilterConditions(filters));

  page = Number.isSafeInteger(page) ? Math.max(1, page) : 1;
  limit = Number.isSafeInteger(limit) ? Math.min(100, Math.max(1, limit)) : 50;
  const offset = Math.max(0, (page - 1) * limit);

  const countResult = await db
    .select({ gender: students.gender, count: count() })
    .from(students)
    .innerJoin(registrations, eq(students.registrationId, registrations.id))
    .where(where)
    .groupBy(students.gender);
  const byGender = Object.fromEntries(countResult.map((row) => [row.gender, Number(row.count)]));
  const total = countResult.reduce((sum, row) => sum + Number(row.count), 0);

  const orderByClauses = sort === "checked_in_desc"
    ? [desc(students.checkedInAt), registrations.iiitName, students.rollNumber]
    : [registrations.iiitName, students.rollNumber];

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
      checkedInBy: students.checkedInBy,
    })
    .from(students)
    .innerJoin(registrations, eq(students.registrationId, registrations.id))
    .where(where)
    .orderBy(...orderByClauses)
    .limit(limit)
    .offset(offset);

  const participations = await getParticipationsForStudents(studentRows.map((row) => row.id));
  const byStudent = new Map();
  for (const p of participations) {
    if (!byStudent.has(p.studentId)) byStudent.set(p.studentId, []);
    byStudent.get(p.studentId).push(p);
  }

  return {
    rows: studentRows.map((row) => ({ ...row, events: byStudent.get(row.id) || [] })),
    total,
    boys: byGender.M || 0,
    girls: byGender.F || 0,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit) || 1,
  };
}

/**
 * Get aggregate statistics across all submitted registrations
 */
export async function getAdminStats() {
  const db = getDb();
  // Locked rosters count from the moment of roster submission, matching the
  // entries list; payment progress is reported separately.
  const lockedStatuses = inArray(registrations.status, ["payment_pending", "submitted"]);

  const [totalIIITsResult, registrationCounts, totalStudentsResult, checkedInStudentsResult, totalEntriesResult, verifiedResult, storage] = await Promise.all([
    db.select({ count: count() }).from(users).where(eq(users.role, "iiit")),
    db.select({ status: registrations.status, count: count() }).from(registrations).where(lockedStatuses).groupBy(registrations.status),
    db.select({ gender: students.gender, count: count() }).from(students)
      .innerJoin(registrations, eq(students.registrationId, registrations.id))
      .where(lockedStatuses)
      .groupBy(students.gender),
    db.select({ count: count() }).from(students)
      .innerJoin(registrations, eq(students.registrationId, registrations.id))
      .where(and(lockedStatuses, eq(students.checkedIn, true))),
    db.select({ count: count() }).from(studentEventParticipations)
      .innerJoin(registrations, eq(studentEventParticipations.registrationId, registrations.id))
      .where(lockedStatuses),
    // An IIIT counts as verified when its current payment is verified and
    // nothing it paid before a reopen is still awaiting verification.
    db.select({ iiitCode: registrations.iiitCode }).from(paymentTransactions)
      .innerJoin(registrations, eq(paymentTransactions.registrationId, registrations.id))
      .where(eq(paymentTransactions.verificationStatus, "verified")),
    getStorageSummary(),
  ]);
  const pendingEarlier = new Set((await db.select({ iiitCode: earlierPayments.iiitCode }).from(earlierPayments)
    .where(eq(earlierPayments.verificationStatus, "pending"))).map((row) => row.iiitCode));

  const byStatus = Object.fromEntries(registrationCounts.map((row) => [row.status, Number(row.count)]));
  const paymentsSubmitted = byStatus.submitted || 0;
  const studentsByGender = Object.fromEntries(totalStudentsResult.map((row) => [row.gender, Number(row.count)]));
  const totalStudents = totalStudentsResult.reduce((sum, row) => sum + Number(row.count), 0);

  return {
    totalIIITs: Number(totalIIITsResult[0]?.count || 0),
    lockedIIITs: paymentsSubmitted + (byStatus.payment_pending || 0),
    paymentsSubmitted,
    paymentsVerified: verifiedResult.filter((row) => !pendingEarlier.has(row.iiitCode)).length,
    totalStudents,
    checkedInStudents: Number(checkedInStudentsResult[0]?.count || 0),
    totalBoys: studentsByGender.M || 0,
    totalGirls: studentsByGender.F || 0,
    totalEventEntries: Number(totalEntriesResult[0]?.count || 0),
    storage,
  };
}

/**
 * Turns a locked roster back into an editable draft so the IIIT can correct it.
 *
 * Allowed until the payment is bank-verified. The roster becomes the IIIT's
 * cloud draft (same slots, names and contact details); the registration, its
 * entries and any submitted payment record are deleted, and the payment proof
 * files are removed from storage. The IIIT then re-submits as normal.
 */
export async function reopenRegistration(iiitCode, adminUsername = null) {
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const [registration] = await tx.select().from(registrations)
      .where(eq(registrations.iiitCode, iiitCode)).limit(1).for("update");
    if (!registration) {
      const error = new Error("This IIIT has no locked roster to reopen");
      error.statusCode = 404;
      throw error;
    }
    const [payment] = await tx.select().from(paymentTransactions)
      .where(eq(paymentTransactions.registrationId, registration.id)).limit(1);
    // Keep what was paid: it counts towards the fee when the IIIT submits
    // again, so they pay (or are refunded) only the difference.
    if (payment && payment.amount > 0) {
      await tx.insert(earlierPayments).values(earlierPaymentFrom(payment, iiitCode, adminUsername));
    }

    const rows = await tx.select({
      id: studentEventParticipations.id,
      sportId: studentEventParticipations.sportId,
      eventId: studentEventParticipations.eventId,
      gender: studentEventParticipations.gender,
      isReserve: studentEventParticipations.isReserve,
      rollNumber: students.rollNumber,
      name: students.name,
      studentGender: students.gender,
    })
      .from(studentEventParticipations)
      .innerJoin(students, eq(studentEventParticipations.studentId, students.id))
      .where(eq(studentEventParticipations.registrationId, registration.id))
      .orderBy(studentEventParticipations.id);

    const slotsMap = {};
    const nextIndex = new Map();
    for (const row of rows) {
      const role = row.isReserve ? "reserve" : "main";
      const groupKey = `${row.sportId}|${row.eventId}|${row.gender}|${role}`;
      const index = nextIndex.get(groupKey) || 0;
      nextIndex.set(groupKey, index + 1);
      slotsMap[getSlotKey(row.sportId, row.eventId, row.gender, role, index)] = {
        rollNumber: row.rollNumber,
        name: row.name,
        gender: row.studentGender,
      };
    }
    const contactDetails = {
      contactName: registration.contactName,
      contactEmail: registration.contactEmail,
      contactPhone: registration.contactPhone,
      arrivalDate: registration.arrivalDate || "",
      arrivalTime: registration.arrivalTime || "",
      travelMode: registration.travelMode || "",
      trainNumber: registration.trainNumber || "",
      arrivalPoint: registration.arrivalPoint || "",
      departureDate: registration.departureDate || "",
      boysSecretaryName: registration.boysSecretaryName || "",
      boysSecretaryPhone: registration.boysSecretaryPhone || "",
      boysSecretaryEmail: registration.boysSecretaryEmail || "",
      girlsSecretaryName: registration.girlsSecretaryName || "",
      girlsSecretaryPhone: registration.girlsSecretaryPhone || "",
      girlsSecretaryEmail: registration.girlsSecretaryEmail || "",
      boysTravelling: registration.boysCount == null ? "" : String(registration.boysCount),
      girlsTravelling: registration.girlsCount == null ? "" : String(registration.girlsCount),
      staffCount: registration.staffCount == null ? "" : String(registration.staffCount),
      notes: registration.notes || "",
    };

    await tx.insert(registrationDrafts)
      .values({ iiitCode, contactDetails, slotsMap, revision: 1, updatedAt: new Date() })
      .onDuplicateKeyUpdate({
        set: { contactDetails, slotsMap, revision: sql`${registrationDrafts.revision} + 1`, updatedAt: new Date() },
      });
    await tx.delete(registrations).where(eq(registrations.id, registration.id));

    return {
      iiitCode,
      students: registration.totalStudentsCount,
      entries: rows.length,
      carriedPayment: payment && payment.amount > 0 ? payment.amount : 0,
    };
  });

  // Remove receipts that belong to no payment (abandoned uploads). Receipts
  // of earlier payments stay. Storage is outside the transaction; a leftover
  // file is harmless.
  try {
    const keep = new Set((await listEarlierPayments(db, iiitCode)).map((row) => row.proofPathname).filter(Boolean));
    const keys = await listProofs(`payment-proofs/${iiitCode}/`);
    await Promise.all(keys.filter((key) => !keep.has(key)).map((key) => deleteProof(key)));
  } catch (error) {
    console.error("Could not tidy payment proofs after reopening:", error.message);
  }
  return result;
}

/**
 * Full active student roster for instant client-side check-in search and caching.
 * Fetches all active students and their event participations in two flat queries.
 */
export async function getCheckInRoster() {
  const db = getDb();
  const activeStatuses = inArray(registrations.status, ["payment_pending", "submitted"]);
  const syncedAt = new Date().toISOString();

  const [studentRows, participationRows] = await Promise.all([
    db
      .select({
        id: students.id,
        iiitCode: registrations.iiitCode,
        iiitName: registrations.iiitName,
        rollNumber: students.rollNumber,
        studentName: students.name,
        studentGender: students.gender,
        checkedIn: students.checkedIn,
        checkedInAt: students.checkedInAt,
        checkedInBy: students.checkedInBy,
        verifiedAt: students.verifiedAt,
        verifiedBy: students.verifiedBy,
      })
      .from(students)
      .innerJoin(registrations, eq(students.registrationId, registrations.id))
      .where(activeStatuses)
      .orderBy(registrations.iiitName, students.rollNumber),
    db
      .select({
        studentId: studentEventParticipations.studentId,
        sportId: studentEventParticipations.sportId,
        eventId: studentEventParticipations.eventId,
        eventGender: studentEventParticipations.gender,
        isReserve: studentEventParticipations.isReserve,
      })
      .from(studentEventParticipations)
      .innerJoin(registrations, eq(studentEventParticipations.registrationId, registrations.id))
      .where(activeStatuses)
      .orderBy(studentEventParticipations.sportId, studentEventParticipations.eventId),
  ]);

  const byStudent = new Map();
  for (const p of participationRows) {
    let list = byStudent.get(p.studentId);
    if (!list) {
      list = [];
      byStudent.set(p.studentId, list);
    }
    list.push({
      sportId: p.sportId,
      eventId: p.eventId,
      eventGender: p.eventGender,
      isReserve: Boolean(p.isReserve),
    });
  }

  return {
    students: studentRows.map((row) => ({
      ...row,
      checkedIn: Boolean(row.checkedIn),
      events: byStudent.get(row.id) || [],
    })),
    syncedAt,
  };
}

/**
 * Lightweight delta of check-in status changes since `sinceDate` for syncing
 * multiple concurrent check-in desks with minimal bandwidth.
 */
export async function getCheckInStatusDelta(sinceDate) {
  const db = getDb();
  const syncedAt = new Date().toISOString();
  // Subtract 2 seconds to absorb clock skew between app/DB/requests.
  const threshold = new Date(sinceDate.getTime() - 2000);

  const rows = await db
    .select({
      id: students.id,
      checkedIn: students.checkedIn,
      checkedInAt: students.checkedInAt,
      checkedInBy: students.checkedInBy,
      verifiedAt: students.verifiedAt,
      verifiedBy: students.verifiedBy,
    })
    .from(students)
    .innerJoin(registrations, eq(students.registrationId, registrations.id))
    .where(and(
      inArray(registrations.status, ["payment_pending", "submitted"]),
      gte(students.updatedAt, threshold),
    ));

  return {
    updates: rows.map((row) => ({
      ...row,
      checkedIn: Boolean(row.checkedIn),
    })),
    syncedAt,
  };
}

/**
 * Marks a student as checked in with a UTC timestamp.
 * Lock-free and idempotent: if already checked in (and override is false),
 * returns the existing check-in record without error.
 */
export async function checkInStudent(studentId, adminUsername, { override = false } = {}) {
  const db = getDb();
  const [student] = await db
    .select({
      id: students.id,
      iiitCode: students.iiitCode,
      iiitName: registrations.iiitName,
      rollNumber: students.rollNumber,
      studentName: students.name,
      studentGender: students.gender,
      checkedIn: students.checkedIn,
      checkedInAt: students.checkedInAt,
      checkedInBy: students.checkedInBy,
    })
    .from(students)
    .innerJoin(registrations, eq(students.registrationId, registrations.id))
    .where(and(eq(students.id, studentId), inArray(registrations.status, ["payment_pending", "submitted"])))
    .limit(1);

  if (!student) {
    const error = new Error("Student not found");
    error.statusCode = 404;
    throw error;
  }

  if (student.checkedIn && !override) {
    return {
      id: student.id,
      iiitCode: student.iiitCode,
      iiitName: student.iiitName,
      rollNumber: student.rollNumber,
      studentName: student.studentName,
      studentGender: student.studentGender,
      checkedIn: true,
      checkedInAt: student.checkedInAt,
      checkedInBy: student.checkedInBy,
      wasAlreadyCheckedIn: true,
      previousCheckedInAt: student.checkedInAt || null,
    };
  }

  const now = new Date();
  await db
    .update(students)
    .set({
      checkedIn: true,
      checkedInAt: now,
      checkedInBy: adminUsername,
      updatedAt: now,
    })
    .where(eq(students.id, student.id));

  return {
    id: student.id,
    iiitCode: student.iiitCode,
    iiitName: student.iiitName,
    rollNumber: student.rollNumber,
    studentName: student.studentName,
    studentGender: student.studentGender,
    checkedIn: true,
    checkedInAt: now,
    checkedInBy: adminUsername,
    wasAlreadyCheckedIn: Boolean(student.checkedIn),
    previousCheckedInAt: student.checkedInAt || null,
  };
}

/**
 * Removes a student's check-in status (undo / mistake correction).
 */
export async function removeCheckInStudent(studentId) {
  const db = getDb();
  const [student] = await db
    .select({
      id: students.id,
      iiitCode: students.iiitCode,
      iiitName: registrations.iiitName,
      rollNumber: students.rollNumber,
      studentName: students.name,
      studentGender: students.gender,
      checkedIn: students.checkedIn,
      checkedInAt: students.checkedInAt,
      checkedInBy: students.checkedInBy,
    })
    .from(students)
    .innerJoin(registrations, eq(students.registrationId, registrations.id))
    .where(and(eq(students.id, studentId), inArray(registrations.status, ["payment_pending", "submitted"])))
    .limit(1);

  if (!student) {
    const error = new Error("Student not found");
    error.statusCode = 404;
    throw error;
  }

  const now = new Date();
  await db
    .update(students)
    .set({
      checkedIn: false,
      checkedInAt: null,
      checkedInBy: null,
      updatedAt: now,
    })
    .where(eq(students.id, student.id));

  return {
    id: student.id,
    iiitCode: student.iiitCode,
    iiitName: student.iiitName,
    rollNumber: student.rollNumber,
    studentName: student.studentName,
    studentGender: student.studentGender,
    checkedIn: false,
    checkedInAt: null,
    checkedInBy: null,
    wasCheckedIn: Boolean(student.checkedIn),
    previousCheckedInAt: student.checkedInAt || null,
    previousCheckedInBy: student.checkedInBy || null,
  };
}

/**
 * Loads one IIIT's locked roster and live per-slot occupancy for the Admin
 * Edit Members panel.
 */
export async function getInstituteMembersForEdit(iiitCode) {
  const db = getDb();
  const [registration] = await db
    .select({
      id: registrations.id,
      iiitCode: registrations.iiitCode,
      iiitName: registrations.iiitName,
      status: registrations.status,
      totalStudentsCount: registrations.totalStudentsCount,
      submittedAt: registrations.submittedAt,
    })
    .from(registrations)
    .where(and(eq(registrations.iiitCode, iiitCode), inArray(registrations.status, ["payment_pending", "submitted"])))
    .limit(1);

  if (!registration) {
    const error = new Error("No locked registration found for this IIIT");
    error.statusCode = 404;
    throw error;
  }

  const [studentRows, participationRows] = await Promise.all([
    db
      .select({
        id: students.id,
        registrationId: students.registrationId,
        iiitCode: students.iiitCode,
        rollNumber: students.rollNumber,
        studentName: students.name,
        studentGender: students.gender,
        checkedIn: students.checkedIn,
        checkedInAt: students.checkedInAt,
        checkedInBy: students.checkedInBy,
        updatedAt: students.updatedAt,
      })
      .from(students)
      .where(eq(students.registrationId, registration.id))
      .orderBy(students.name, students.rollNumber),
    db
      .select({
        id: studentEventParticipations.id,
        studentId: studentEventParticipations.studentId,
        sportId: studentEventParticipations.sportId,
        eventId: studentEventParticipations.eventId,
        eventGender: studentEventParticipations.gender,
        isReserve: studentEventParticipations.isReserve,
      })
      .from(studentEventParticipations)
      .where(eq(studentEventParticipations.registrationId, registration.id))
      .orderBy(studentEventParticipations.sportId, studentEventParticipations.eventId),
  ]);

  const byStudent = new Map();
  for (const p of participationRows) {
    if (!byStudent.has(p.studentId)) byStudent.set(p.studentId, []);
    byStudent.get(p.studentId).push({
      sportId: p.sportId,
      eventId: p.eventId,
      eventGender: p.eventGender,
      isReserve: Boolean(p.isReserve),
    });
  }

  const normalizedStudents = studentRows.map((row) => ({
    ...row,
    iiitName: registration.iiitName,
    checkedIn: Boolean(row.checkedIn),
    events: byStudent.get(row.id) || [],
  }));

  const occupancy = buildRosterOccupancy(
    studentRows.map((s) => ({ id: s.id, gender: s.studentGender })),
    participationRows
  );

  return {
    registration,
    students: normalizedStudents,
    occupancy,
  };
}

/**
 * Updates a single student's name, roll number, and/or sport participations
 * atomically while enforcing the IIIT's rulebook quotas and team limits.
 */
export async function updateStudentMember(studentId, { name, rollNumber, gender, events }) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: students.id,
        registrationId: students.registrationId,
        iiitCode: students.iiitCode,
        rollNumber: students.rollNumber,
        name: students.name,
        gender: students.gender,
        checkedIn: students.checkedIn,
        checkedInAt: students.checkedInAt,
        checkedInBy: students.checkedInBy,
      })
      .from(students)
      .where(eq(students.id, studentId))
      .limit(1);

    if (!target) {
      const error = new Error("Student not found");
      error.statusCode = 404;
      throw error;
    }

    const [registration] = await tx
      .select({
        id: registrations.id,
        iiitCode: registrations.iiitCode,
        iiitName: registrations.iiitName,
        status: registrations.status,
      })
      .from(registrations)
      .where(and(eq(registrations.id, target.registrationId), inArray(registrations.status, ["payment_pending", "submitted"])))
      .limit(1)
      .for("update");

    if (!registration) {
      const error = new Error("This student's registration is no longer locked");
      error.statusCode = 404;
      throw error;
    }

    const [rosterStudents, rosterParticipations] = await Promise.all([
      tx
        .select({
          id: students.id,
          rollNumber: students.rollNumber,
          name: students.name,
          gender: students.gender,
        })
        .from(students)
        .where(eq(students.registrationId, registration.id)),
      tx
        .select({
          id: studentEventParticipations.id,
          studentId: studentEventParticipations.studentId,
          sportId: studentEventParticipations.sportId,
          eventId: studentEventParticipations.eventId,
          gender: studentEventParticipations.gender,
          isReserve: studentEventParticipations.isReserve,
        })
        .from(studentEventParticipations)
        .where(eq(studentEventParticipations.registrationId, registration.id)),
    ]);

    const previousEvents = rosterParticipations
      .filter((p) => p.studentId === studentId)
      .map((p) => ({
        sportId: p.sportId,
        eventId: p.eventId,
        eventGender: p.gender,
        isReserve: Boolean(p.isReserve),
      }));

    const validation = validateMemberEdit({
      students: rosterStudents,
      participations: rosterParticipations,
      targetStudentId: studentId,
      nextName: name,
      nextRollNumber: rollNumber,
      nextEvents: events,
      nextGender: gender,
    });

    if (!validation.isValid) {
      const isDuplicateRoll = validation.errors.some((msg) => msg.includes("already assigned"));
      const error = new Error(validation.errors[0] || "Invalid member update");
      error.statusCode = isDuplicateRoll ? 409 : 400;
      error.details = validation.errors;
      throw error;
    }

    const now = new Date();
    const { normalizedName, normalizedRollNumber, normalizedGender, normalizedEvents } = validation;
    const genderChanged = normalizedGender !== target.gender;

    await tx
      .update(students)
      .set({
        name: normalizedName,
        rollNumber: normalizedRollNumber,
        gender: normalizedGender,
        updatedAt: now,
      })
      .where(eq(students.id, studentId));

    if (genderChanged) {
      const boysCount = rosterStudents.filter((s) => (s.id === studentId ? normalizedGender : s.gender) === "M").length;
      await tx
        .update(registrations)
        .set({ boysCount, girlsCount: rosterStudents.length - boysCount, updatedAt: now })
        .where(eq(registrations.id, registration.id));
    }

    // Replace participations for this student inside the locked transaction
    await tx
      .delete(studentEventParticipations)
      .where(eq(studentEventParticipations.studentId, studentId));

    if (normalizedEvents.length > 0) {
      await tx.insert(studentEventParticipations).values(
        normalizedEvents.map((ev) => ({
          registrationId: registration.id,
          studentId,
          sportId: ev.sportId,
          eventId: ev.eventId,
          gender: ev.gender,
          isReserve: ev.isReserve,
        }))
      );
    }

    // Recompute occupancy after the update
    const updatedParticipations = [
      ...rosterParticipations.filter((p) => p.studentId !== studentId),
      ...normalizedEvents.map((ev) => ({
        studentId,
        sportId: ev.sportId,
        eventId: ev.eventId,
        gender: ev.gender,
        isReserve: ev.isReserve,
      })),
    ];

    const occupancy = buildRosterOccupancy(
      rosterStudents.map((s) => (s.id === studentId ? { ...s, gender: normalizedGender } : s)),
      updatedParticipations
    );

    return {
      student: {
        id: target.id,
        registrationId: target.registrationId,
        iiitCode: registration.iiitCode,
        iiitName: registration.iiitName,
        rollNumber: normalizedRollNumber,
        studentName: normalizedName,
        studentGender: normalizedGender,
        checkedIn: Boolean(target.checkedIn),
        checkedInAt: target.checkedInAt || null,
        checkedInBy: target.checkedInBy || null,
        updatedAt: now,
        events: normalizedEvents.map((ev) => ({
          sportId: ev.sportId,
          eventId: ev.eventId,
          eventGender: ev.gender,
          isReserve: ev.isReserve,
        })),
      },
      previous: {
        studentName: target.name,
        rollNumber: target.rollNumber,
        gender: target.gender,
        events: previousEvents,
      },
      warnings: validation.warnings,
      occupancy,
    };
  });
}

/**
 * Adds a brand-new student member to an IIIT's locked registration atomically,
 * enforcing contingent headcount/gender caps, unique roll number, and all
 * sport/team limits, and keeping registration headcount columns in sync.
 */
export async function createStudentMember(iiitCode, { name, rollNumber, gender, events }) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [registration] = await tx
      .select({
        id: registrations.id,
        iiitCode: registrations.iiitCode,
        iiitName: registrations.iiitName,
        status: registrations.status,
      })
      .from(registrations)
      .where(and(eq(registrations.iiitCode, iiitCode), inArray(registrations.status, ["payment_pending", "submitted"])))
      .limit(1)
      .for("update");

    if (!registration) {
      const error = new Error("No locked registration found for this IIIT");
      error.statusCode = 404;
      throw error;
    }

    const [rosterStudents, rosterParticipations] = await Promise.all([
      tx
        .select({
          id: students.id,
          rollNumber: students.rollNumber,
          name: students.name,
          gender: students.gender,
        })
        .from(students)
        .where(eq(students.registrationId, registration.id)),
      tx
        .select({
          id: studentEventParticipations.id,
          studentId: studentEventParticipations.studentId,
          sportId: studentEventParticipations.sportId,
          eventId: studentEventParticipations.eventId,
          gender: studentEventParticipations.gender,
          isReserve: studentEventParticipations.isReserve,
        })
        .from(studentEventParticipations)
        .where(eq(studentEventParticipations.registrationId, registration.id)),
    ]);

    const validation = validateNewMember({
      students: rosterStudents,
      participations: rosterParticipations,
      name,
      rollNumber,
      gender,
      events,
    });

    if (!validation.isValid) {
      const isDuplicateRoll = validation.errors.some((msg) => msg.includes("already assigned"));
      const error = new Error(validation.errors[0] || "Invalid new member details");
      error.statusCode = isDuplicateRoll ? 409 : 400;
      error.details = validation.errors;
      throw error;
    }

    const now = new Date();
    const { normalizedName, normalizedRollNumber, normalizedGender, normalizedEvents } = validation;

    const [insertResult] = await tx.insert(students).values({
      registrationId: registration.id,
      iiitCode: registration.iiitCode,
      rollNumber: normalizedRollNumber,
      name: normalizedName,
      gender: normalizedGender,
      checkedIn: false,
      createdAt: now,
      updatedAt: now,
    });

    const newStudentId = Number(insertResult?.insertId);
    if (!Number.isSafeInteger(newStudentId) || newStudentId < 1) {
      throw new Error("MySQL did not return a valid student id");
    }

    await tx.insert(studentEventParticipations).values(
      normalizedEvents.map((ev) => ({
        registrationId: registration.id,
        studentId: newStudentId,
        sportId: ev.sportId,
        eventId: ev.eventId,
        gender: ev.gender,
        isReserve: ev.isReserve,
      }))
    );

    const updatedRosterStudents = [
      ...rosterStudents,
      {
        id: newStudentId,
        rollNumber: normalizedRollNumber,
        name: normalizedName,
        gender: normalizedGender,
      },
    ];
    const totalStudentsCount = updatedRosterStudents.length;
    const boysCount = updatedRosterStudents.filter((s) => s.gender === "M").length;
    const girlsCount = updatedRosterStudents.filter((s) => s.gender === "F").length;

    await tx
      .update(registrations)
      .set({
        totalStudentsCount,
        boysCount,
        girlsCount,
        updatedAt: now,
      })
      .where(eq(registrations.id, registration.id));

    const updatedParticipations = [
      ...rosterParticipations,
      ...normalizedEvents.map((ev) => ({
        studentId: newStudentId,
        sportId: ev.sportId,
        eventId: ev.eventId,
        gender: ev.gender,
        isReserve: ev.isReserve,
      })),
    ];

    const occupancy = buildRosterOccupancy(updatedRosterStudents, updatedParticipations);

    return {
      student: {
        id: newStudentId,
        registrationId: registration.id,
        iiitCode: registration.iiitCode,
        iiitName: registration.iiitName,
        rollNumber: normalizedRollNumber,
        studentName: normalizedName,
        studentGender: normalizedGender,
        checkedIn: false,
        checkedInAt: null,
        checkedInBy: null,
        updatedAt: now,
        events: normalizedEvents.map((ev) => ({
          sportId: ev.sportId,
          eventId: ev.eventId,
          eventGender: ev.gender,
          isReserve: ev.isReserve,
        })),
      },
      registrationCounts: {
        totalStudentsCount,
        boysCount,
        girlsCount,
      },
      warnings: validation.warnings,
      occupancy,
    };
  });
}

/**
 * Permanently removes one student and their event entries from an IIIT's
 * locked registration, keeping the registration headcount columns in sync.
 * Payment records are left as they were submitted.
 */
export async function deleteStudentMember(studentId) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ registrationId: students.registrationId })
      .from(students)
      .where(eq(students.id, studentId))
      .limit(1);

    if (!found) {
      const error = new Error("Student not found");
      error.statusCode = 404;
      throw error;
    }

    const [registration] = await tx
      .select({ id: registrations.id, iiitCode: registrations.iiitCode, iiitName: registrations.iiitName })
      .from(registrations)
      .where(and(eq(registrations.id, found.registrationId), inArray(registrations.status, ["payment_pending", "submitted"])))
      .limit(1)
      .for("update");

    if (!registration) {
      const error = new Error("This student's registration is no longer locked");
      error.statusCode = 404;
      throw error;
    }

    const rosterStudents = await tx.select().from(students).where(eq(students.registrationId, registration.id));
    const rosterParticipations = await tx
      .select()
      .from(studentEventParticipations)
      .where(eq(studentEventParticipations.registrationId, registration.id));

    const validation = validateMemberRemoval({
      students: rosterStudents,
      participations: rosterParticipations,
      targetStudentId: studentId,
    });
    if (!validation.isValid) {
      const error = new Error(validation.errors[0]);
      error.statusCode = 400;
      error.details = validation.errors;
      throw error;
    }

    // Event entries go with the student (ON DELETE CASCADE).
    const [deleteResult] = await tx.delete(students).where(eq(students.id, studentId));
    if (deleteResult.affectedRows !== 1) {
      const error = new Error("Student not found");
      error.statusCode = 404;
      throw error;
    }

    const target = rosterStudents.find((s) => s.id === studentId);
    const remaining = rosterStudents.filter((s) => s.id !== studentId);
    const boysCount = remaining.filter((s) => s.gender === "M").length;
    const registrationCounts = {
      totalStudentsCount: remaining.length,
      boysCount,
      girlsCount: remaining.length - boysCount,
    };
    await tx
      .update(registrations)
      .set({ ...registrationCounts, updatedAt: new Date() })
      .where(eq(registrations.id, registration.id));

    return {
      student: {
        id: target.id,
        iiitCode: registration.iiitCode,
        iiitName: registration.iiitName,
        rollNumber: target.rollNumber,
        studentName: target.name,
        studentGender: target.gender,
        checkedIn: Boolean(target.checkedIn),
        checkedInAt: target.checkedInAt || null,
        checkedInBy: target.checkedInBy || null,
        verifiedAt: target.verifiedAt || null,
        verifiedBy: target.verifiedBy || null,
        events: rosterParticipations
          .filter((p) => p.studentId === studentId)
          .map((p) => ({
            sportId: p.sportId,
            eventId: p.eventId,
            eventGender: p.gender,
            isReserve: Boolean(p.isReserve),
          })),
      },
      registrationCounts,
      warnings: validation.warnings,
    };
  });
}
