import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/security/respond";
import { requireAuth } from "@/lib/auth/session";
import { LIMITS, enforce } from "@/lib/security/rate-limit";
import { audit } from "@/lib/security/audit";
import { getClientIp } from "@/lib/security/request";
import { checkInStudent, removeCheckInStudent, setStudentFoodPreference } from "@/lib/admin/service";
import { FOOD_PREFERENCES } from "@/lib/checkin/food";

export const runtime = "nodejs";

const foodSchema = z.enum(FOOD_PREFERENCES, { error: "Choose Veg or Non-veg" });

const bodySchema = z.object({
  override: z.boolean().optional().default(false),
  foodPreference: foodSchema,
});

const changeFoodSchema = z.object({ foodPreference: foodSchema });

function parseStudentId(id) {
  const studentId = Number(id);
  return Number.isInteger(studentId) && studentId > 0 ? studentId : null;
}

export async function POST(request, context) {
  try {
    const admin = await requireAuth(["admin", "checkin"]);
    await enforce(`checkin:${admin.userId}`, LIMITS.checkIn);

    const { id } = await context.params;
    const studentId = Number(id);
    if (!Number.isInteger(studentId) || studentId <= 0) {
      return NextResponse.json({ error: "Invalid student ID" }, { status: 400 });
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(rawBody);
    if (!parsed.success) {
      const missingFood = parsed.error.issues.some((issue) => issue.path[0] === "foodPreference");
      return NextResponse.json({ error: missingFood ? "Choose Veg or Non-veg before checking in" : "Invalid check-in request" }, { status: 400 });
    }

    const { override, foodPreference } = parsed.data;
    const result = await checkInStudent(studentId, admin.username, { override, foodPreference });

    await audit({
      actor: admin.username,
      role: admin.role,
      action: result.wasAlreadyCheckedIn ? "student_checkin_override" : "student_checkin",
      target: `${result.iiitCode}:${result.rollNumber}`,
      ip: await getClientIp(),
      details: {
        studentId: result.id,
        override,
        foodPreference: result.foodPreference,
        previousCheckedInAt: result.previousCheckedInAt,
      },
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error("Student check-in failed:", error);
    return errorResponse(error, "Could not check in student");
  }
}

export async function DELETE(_request, context) {
  try {
    const admin = await requireAuth(["admin", "checkin"]);
    await enforce(`checkin:${admin.userId}`, LIMITS.checkIn);

    const { id } = await context.params;
    const studentId = Number(id);
    if (!Number.isInteger(studentId) || studentId <= 0) {
      return NextResponse.json({ error: "Invalid student ID" }, { status: 400 });
    }

    const result = await removeCheckInStudent(studentId);

    await audit({
      actor: admin.username,
      role: admin.role,
      action: "student_checkin_removed",
      target: `${result.iiitCode}:${result.rollNumber}`,
      ip: await getClientIp(),
      details: {
        studentId: result.id,
        wasCheckedIn: result.wasCheckedIn,
        previousCheckedInAt: result.previousCheckedInAt,
        previousCheckedInBy: result.previousCheckedInBy,
        previousFoodPreference: result.previousFoodPreference,
      },
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error("Remove student check-in failed:", error);
    return errorResponse(error, "Could not remove check-in");
  }
}

/** Changes the meal choice of a student who is already checked in. */
export async function PATCH(request, context) {
  try {
    const admin = await requireAuth(["admin", "checkin"]);
    await enforce(`checkin:${admin.userId}`, LIMITS.checkIn);

    const { id } = await context.params;
    const studentId = parseStudentId(id);
    if (!studentId) {
      return NextResponse.json({ error: "Invalid student ID" }, { status: 400 });
    }

    const parsed = changeFoodSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Choose Veg or Non-veg" }, { status: 400 });
    }

    const result = await setStudentFoodPreference(studentId, parsed.data.foodPreference);

    await audit({
      actor: admin.username,
      role: admin.role,
      action: "student_food_changed",
      target: `${result.iiitCode}:${result.rollNumber}`,
      ip: await getClientIp(),
      details: {
        studentId: result.id,
        foodPreference: result.foodPreference,
        previousFoodPreference: result.previousFoodPreference,
      },
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error("Change meal choice failed:", error);
    return errorResponse(error, "Could not change the meal choice");
  }
}
