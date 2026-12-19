import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/security/respond";
import { requireAuth } from "@/lib/auth/session";
import { LIMITS, enforce } from "@/lib/security/rate-limit";
import { audit } from "@/lib/security/audit";
import { getClientIp } from "@/lib/security/request";
import { setStudentVerified } from "@/lib/admin/verify";

export const runtime = "nodejs";

const bodySchema = z.object({ verified: z.boolean() });

/** Desk/admin: mark a student as re-verified in person (or undo). Check-in is not changed. */
export async function POST(request, context) {
  try {
    const user = await requireAuth(["admin", "checkin"]);
    await enforce(`checkin:${user.userId}`, LIMITS.checkIn);
    const { id } = await context.params;
    const studentId = Number(id);
    if (!Number.isInteger(studentId) || studentId <= 0) {
      return NextResponse.json({ error: "Invalid student ID" }, { status: 400 });
    }
    const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    const result = await setStudentVerified(studentId, user.username, parsed.data.verified);
    await audit({
      actor: user.username,
      role: user.role,
      action: parsed.data.verified ? "student_verified" : "student_verify_removed",
      target: `${result.iiitCode}:${result.rollNumber}`,
      ip: await getClientIp(),
      details: { studentId: result.id },
    });
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error("Student verify failed:", error);
    return errorResponse(error, "Could not save verification");
  }
}
