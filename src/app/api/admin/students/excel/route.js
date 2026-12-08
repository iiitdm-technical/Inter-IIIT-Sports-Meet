import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/security/respond";
import { LIMITS, enforce } from "@/lib/security/rate-limit";
import { requireAuth } from "@/lib/auth/session";
import { generateAdminStudentsMasterExcel } from "@/lib/excel/students-workbook";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await requireAuth(["admin"]);
    await enforce(`download:${session.userId}`, LIMITS.download);

    const { buffer, filename } = await generateAdminStudentsMasterExcel();

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Admin students Excel export error:", error);
    return errorResponse(error, "Failed to generate students master Excel workbook");
  }
}
