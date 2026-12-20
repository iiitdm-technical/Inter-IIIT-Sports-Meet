import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/security/respond";
import { requireAuth } from "@/lib/auth/session";
import { assertCanEditMembers } from "@/lib/auth/member-editors";
import { LIMITS, enforce } from "@/lib/security/rate-limit";
import { audit } from "@/lib/security/audit";
import { getClientIp } from "@/lib/security/request";
import { deleteStudentMember, updateStudentMember } from "@/lib/admin/service";

export const runtime = "nodejs";

const updateMemberSchema = z.object({
  name: z.string().trim().min(1, "Student name is required").max(128, "Student name is too long"),
  rollNumber: z.string().trim().min(1, "Roll number is required").max(64, "Roll number is too long"),
  gender: z.enum(["M", "F"], { error: "Gender must be M or F" }).optional(),
  events: z
    .array(
      z.object({
        sportId: z.string().trim().min(1),
        eventId: z.string().trim().min(1),
        eventGender: z.enum(["M", "F", "mixed"]),
        isReserve: z.boolean().optional().default(false),
      })
    )
    .min(1, "A member must remain in at least one sport or event")
    .max(40, "Too many events"),
});

export async function PATCH(request, context) {
  try {
    const admin = assertCanEditMembers(await requireAuth(["admin", "checkin"]));
    await enforce(`admin_member_edit:${admin.userId}`, LIMITS.adminWrite);

    const { id } = await context.params;
    const studentId = Number(id);
    if (!Number.isInteger(studentId) || studentId <= 0) {
      return NextResponse.json({ error: "Invalid student ID" }, { status: 400 });
    }

    const rawBody = await request.json().catch(() => null);
    const parsed = updateMemberSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstMessage = parsed.error.issues?.[0]?.message || "Invalid member details";
      return NextResponse.json(
        {
          error: firstMessage,
          details: parsed.error.issues.map((issue) => issue.message),
        },
        { status: 400 }
      );
    }

    const result = await updateStudentMember(studentId, {
      name: parsed.data.name,
      rollNumber: parsed.data.rollNumber,
      gender: parsed.data.gender,
      events: parsed.data.events,
    });

    await audit({
      actor: admin.username,
      role: admin.role,
      action: "student_member_updated",
      target: `${result.student.iiitCode}:${result.student.rollNumber}`,
      ip: await getClientIp(),
      details: {
        studentId: result.student.id,
        before: result.previous,
        after: {
          studentName: result.student.studentName,
          rollNumber: result.student.rollNumber,
          gender: result.student.studentGender,
          events: result.student.events,
        },
        warnings: result.warnings,
      },
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error("Admin update member failed:", error);
    return errorResponse(error, "Could not update member");
  }
}

/** Delete a player from their IIIT's registration. Admins only, not desk accounts. */
export async function DELETE(request, context) {
  try {
    const admin = await requireAuth(["admin"]);
    await enforce(`admin_member_delete:${admin.userId}`, LIMITS.adminWrite);

    const { id } = await context.params;
    const studentId = Number(id);
    if (!Number.isInteger(studentId) || studentId <= 0) {
      return NextResponse.json({ error: "Invalid student ID" }, { status: 400 });
    }

    const result = await deleteStudentMember(studentId);

    // The row is gone, so the log keeps everything needed to add them back.
    await audit({
      actor: admin.username,
      role: admin.role,
      action: "student_member_deleted",
      target: `${result.student.iiitCode}:${result.student.rollNumber}`,
      ip: await getClientIp(),
      details: {
        before: result.student,
        registrationCounts: result.registrationCounts,
        warnings: result.warnings,
      },
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error("Admin delete member failed:", error);
    return errorResponse(error, "Could not delete member");
  }
}
