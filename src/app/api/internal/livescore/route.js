import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/security/respond";
import { audit } from "@/lib/security/audit";
import { addToTeam, exportForLivescore, getTeamRoster, listCollegeMembers, removeFromTeam, updateIdentity } from "@/lib/livescore/rosters";

export const runtime = "nodejs";

/**
 * Server-to-server API for the live-scores app. Only the live-scores server
 * holds LIVESCORE_SYNC_TOKEN; browsers never call this. Edits run through the
 * same Edit Members service (all rulebook limits) and are audited as
 * "livescore:<username>" with the live-scores admin who made them.
 */
function requireSyncToken(request) {
  const expected = process.env.LIVESCORE_SYNC_TOKEN || "";
  if (expected.length < 32) {
    const error = new Error("Live-scores link is not configured");
    error.statusCode = 503;
    throw error;
  }
  const header = request.headers.get("authorization") || "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  if (!given || !crypto.timingSafeEqual(a, b)) {
    const error = new Error("Not authorised");
    error.statusCode = 401;
    throw error;
  }
}

const code = z.string().trim().min(1).max(64);
const sportId = z.string().trim().min(1).max(64);
const gender = z.enum(["M", "F"]);
const actor = z.string().trim().min(1).max(64);

const postSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("add"),
    actor,
    iiitCode: code,
    sportId,
    gender,
    isReserve: z.boolean().optional().default(false),
    studentId: z.number().int().positive().optional(),
    newStudent: z
      .object({
        name: z.string().trim().min(1, "Student name is required").max(128),
        rollNumber: z.string().trim().min(1, "Roll number is required").max(64),
      })
      .optional(),
  }),
  z.object({ op: z.literal("remove"), actor, iiitCode: code, sportId, gender, studentId: z.number().int().positive() }),
  z.object({
    op: z.literal("identity"),
    actor,
    iiitCode: code,
    studentId: z.number().int().positive(),
    name: z.string().trim().min(1, "Student name is required").max(128),
    rollNumber: z.string().trim().min(1, "Roll number is required").max(64),
  }),
]);

const noStore = { headers: { "Cache-Control": "no-store" } };

export async function GET(request) {
  try {
    requireSyncToken(request);
    const { searchParams } = new URL(request.url);
    const op = searchParams.get("op");
    if (op === "export") {
      return NextResponse.json({ success: true, data: await exportForLivescore() }, noStore);
    }
    const iiitCode = code.parse(searchParams.get("iiitCode") || "");
    if (op === "team") {
      const data = await getTeamRoster(iiitCode, sportId.parse(searchParams.get("sportId") || ""), gender.parse(searchParams.get("gender")));
      return NextResponse.json({ success: true, data }, noStore);
    }
    if (op === "members") {
      return NextResponse.json({ success: true, data: await listCollegeMembers(iiitCode) }, noStore);
    }
    return NextResponse.json({ error: "Unknown operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    return errorResponse(error, "Could not load the team list");
  }
}

export async function POST(request) {
  try {
    requireSyncToken(request);
    // The live-scores app keeps its own copy of team lists; it must never change
    // registrations here. Writes stay off unless explicitly re-enabled.
    if (process.env.LIVESCORE_ALLOW_WRITES !== "true") {
      return NextResponse.json(
        { error: "Team changes in the live-scores app no longer change the main website. Edit players on the main website's Edit Members." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }
    const parsed = postSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues?.[0]?.message || "Invalid request" }, { status: 400 });
    }
    const body = parsed.data;
    let result;
    if (body.op === "add") result = await addToTeam(body);
    else if (body.op === "remove") result = await removeFromTeam(body);
    else result = await updateIdentity(body);

    await audit({
      actor: `livescore:${body.actor}`,
      role: "livescore",
      action: `livescore_team_${body.op}`,
      target: `${body.iiitCode}:${result.student?.rollNumber || body.studentId || ""}`,
      details: {
        sportId: body.sportId || null,
        gender: body.gender || null,
        studentId: result.student?.id ?? body.studentId ?? null,
        name: result.student?.studentName ?? null,
        created: result.created ?? false,
      },
    });
    return NextResponse.json({ success: true, data: result }, noStore);
  } catch (error) {
    return errorResponse(error, "Could not save the change");
  }
}
