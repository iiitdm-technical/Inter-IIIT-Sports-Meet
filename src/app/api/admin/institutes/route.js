import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/security/respond";
import { requireAuth } from "@/lib/auth/session";
import { getCheckInInstitutes } from "@/lib/admin/service";

export const runtime = "nodejs";

export async function GET() {
  try {
    await requireAuth(["admin", "checkin"]);
    const list = await getCheckInInstitutes();
    return NextResponse.json({
      success: true,
      data: list,
    });
  } catch (error) {
    console.error("Check-in institutes list error:", error);
    return errorResponse(error, "Failed to fetch institutes");
  }
}
