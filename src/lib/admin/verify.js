import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/index.js";
import { registrations, students } from "@/db/schema.js";

import { VERIFY_IIITS } from "./verify-config.js";
export { VERIFY_IIITS };

/** Records (or clears) a second identity check. Does not change check-in or the ID card. */
export async function setStudentVerified(studentId, username, verified) {
  const db = getDb();
  const [row] = await db
    .select({ id: students.id, iiitCode: students.iiitCode, rollNumber: students.rollNumber, name: students.name, checkedIn: students.checkedIn })
    .from(students)
    .innerJoin(registrations, eq(students.registrationId, registrations.id))
    .where(and(eq(students.id, studentId), inArray(registrations.status, ["payment_pending", "submitted"])))
    .limit(1);
  if (!row) {
    const error = new Error("Student not found");
    error.statusCode = 404;
    throw error;
  }
  if (!VERIFY_IIITS.includes(row.iiitCode)) {
    const error = new Error("Verification is not enabled for this college");
    error.statusCode = 400;
    throw error;
  }
  const now = new Date();
  await db
    .update(students)
    .set(verified ? { verifiedAt: now, verifiedBy: username, updatedAt: now } : { verifiedAt: null, verifiedBy: null, updatedAt: now })
    .where(eq(students.id, studentId));
  return { id: row.id, iiitCode: row.iiitCode, rollNumber: row.rollNumber, name: row.name, verifiedAt: verified ? now.toISOString() : null, verifiedBy: verified ? username : null };
}
