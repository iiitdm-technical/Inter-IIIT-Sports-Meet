import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/security/respond";
import { requireAuth } from "@/lib/auth/session";
import { getInstituteMembersForEdit } from "@/lib/admin/service";

export const runtime = "nodejs";

export async function GET(request) {
  try {
    await requireAuth(["admin"]);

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
