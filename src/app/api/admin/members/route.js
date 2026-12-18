import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/security/respond";
import { requireAuth } from "@/lib/auth/session";
import { assertCanEditMembers } from "@/lib/auth/member-editors";
import { LIMITS, enforce } from "@/lib/security/rate-limit";
import { audit } from "@/lib/security/audit";
import { getClientIp } from "@/lib/security/request";
import { createStudentMember, getInstituteMembersForEdit } from "@/lib/admin/service";

export const runtime = "nodejs";

const createMemberSchema = z.object({
  iiitCode: z.string().trim().min(1, "Select an IIIT"),
  name: z.string().trim().min(1, "Student name is required").max(128, "Student name is too long"),
  rollNumber: z.string().trim().min(1, "Roll number is required").max(64, "Roll number is too long"),
  gender: z.enum(["M", "F"], { error: "Gender must be M or F" }),
  events: z
    .array(
      z.object({
        sportId: z.string().trim().min(1),
        eventId: z.string().trim().min(1),
        eventGender: z.enum(["M", "F", "mixed"]),
        isReserve: z.boolean().optional().default(false),
      })
    )
    .min(1, "A new member must be entered in at least one sport or event")
    .max(40, "Too many events"),
});

export async function GET(request) {
  try {
    assertCanEditMembers(await requireAuth(["admin", "checkin"]));

    const { searchParams } = new URL(request.url);
    const iiitCode = (searchParams.get("iiitCode") || "").trim();
    if (!iiitCode) {
      return NextResponse.json({ error: "Select an IIIT to load its members" }, { status: 400 });
    }

    const data = await getInstituteMembersForEdit(iiitCode);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("Admin edit-members fetch error:", error);
    return errorResponse(error, "Could not load institute members");
  }
}

export async function POST(request) {
  try {
    const admin = assertCanEditMembers(await requireAuth(["admin", "checkin"]));
    await enforce(`admin_member_create:${admin.userId}`, LIMITS.adminWrite);

    const rawBody = await request.json().catch(() => null);
    const parsed = createMemberSchema.safeParse(rawBody);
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

    const result = await createStudentMember(parsed.data.iiitCode, {
      name: parsed.data.name,
      rollNumber: parsed.data.rollNumber,
      gender: parsed.data.gender,
      events: parsed.data.events,
    });

    await audit({
      actor: admin.username,
      role: admin.role,
      action: "student_member_created",
      target: `${result.student.iiitCode}:${result.student.rollNumber}`,
      ip: await getClientIp(),
      details: {
        studentId: result.student.id,
        studentName: result.student.studentName,
        rollNumber: result.student.rollNumber,
        gender: result.student.studentGender,
        events: result.student.events,
        registrationCounts: result.registrationCounts,
        warnings: result.warnings,
      },
    });

    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error) {
    console.error("Admin create member failed:", error);
    return errorResponse(error, "Could not create member");
  }
}
