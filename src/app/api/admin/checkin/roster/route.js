import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/security/respond";
import { requireAuth } from "@/lib/auth/session";
import { getCheckInRoster, getCheckInStatusDelta } from "@/lib/admin/service";

export const runtime = "nodejs";

export async function GET(request) {
  try {
    await requireAuth(["admin", "checkin"]);

    const { searchParams } = new URL(request.url);
    const sinceParam = searchParams.get("since");

    if (sinceParam) {
      const sinceDate = new Date(sinceParam);
      if (Number.isNaN(sinceDate.getTime())) {
        return NextResponse.json({ error: "Invalid since timestamp" }, { status: 400 });
      }
      const delta = await getCheckInStatusDelta(sinceDate);
      return NextResponse.json(
        { success: true, data: delta },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const roster = await getCheckInRoster();
    return NextResponse.json(
      { success: true, data: roster },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Check-in roster fetch failed:", error);
    return errorResponse(error, "Failed to load check-in roster");
  }
}
