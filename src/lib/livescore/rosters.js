/**
 * Team rosters for the live-scores app (livescoreinteriiit.iiitdm.ac.in).
 *
 * The registration database here is the single source of truth: the
 * live-scores server reads a college's team for a sport from here and sends
 * admin corrections back through these functions, which reuse the Edit Members
 * service so every rulebook limit is enforced exactly as on the admin page.
 */
import { inArray } from "drizzle-orm";
import { getDb } from "@/db/index.js";
import { registrations } from "@/db/schema.js";
import { createStudentMember, getInstituteMembersForEdit, updateStudentMember } from "@/lib/admin/service";
import { GLOBAL_RULES, SPORTS_CONFIG } from "@/lib/sports/config";

/** Head-to-head sports in the live-scores app all register as one "team" event per gender. */
const TEAM_EVENT_ID = "team";

function badRequest(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export function assertTeamSport(sportId, gender) {
  const sport = SPORTS_CONFIG[sportId];
  if (!sport || sport.type !== "team") throw badRequest("Team lists are available for team sports only");
  if (gender !== "M" && gender !== "F") throw badRequest("Gender must be M or F");
  if (!sport.genders?.includes(gender)) throw badRequest(`${sport.name} has no ${gender === "M" ? "men's" : "women's"} team`);
  return sport;
}

const inTeam = (sportId, gender) => (ev) => ev.sportId === sportId && ev.eventGender === gender;

function toPlayer(member, sportId, gender) {
  const entry = member.events.find(inTeam(sportId, gender));
  return {
    id: member.id,
    name: member.studentName,
    rollNumber: member.rollNumber,
    gender: member.studentGender,
    isReserve: Boolean(entry?.isReserve),
    checkedIn: Boolean(member.checkedIn),
    checkedInAt: member.checkedInAt || null,
  };
}

/** One college's registered team for a sport and gender (main players first, then reserves). */
export async function getTeamRoster(iiitCode, sportId, gender) {
  const sport = assertTeamSport(sportId, gender);
  const data = await getInstituteMembersForEdit(iiitCode);
  const players = data.students
    .filter((m) => m.events.some(inTeam(sportId, gender)))
    .map((m) => toPlayer(m, sportId, gender))
    .sort((a, b) => Number(a.isReserve) - Number(b.isReserve) || a.name.localeCompare(b.name));
  return {
    iiitCode: data.registration.iiitCode,
    iiitName: data.registration.iiitName,
    sportId,
    gender,
    teamLimit: sport.teamLimits?.[gender] ?? null,
    players,
  };
}

/** Everyone registered for a college (for the "add an existing student" picker). */
export async function listCollegeMembers(iiitCode) {
  const data = await getInstituteMembersForEdit(iiitCode);
  return {
    iiitCode: data.registration.iiitCode,
    iiitName: data.registration.iiitName,
    members: data.students.map((m) => ({
      id: m.id,
      name: m.studentName,
      rollNumber: m.rollNumber,
      gender: m.studentGender,
      sports: [...new Set(m.events.map((e) => e.sportId))],
    })),
  };
}

async function loadMember(iiitCode, studentId) {
  const data = await getInstituteMembersForEdit(iiitCode);
  const member = data.students.find((m) => m.id === studentId);
  if (!member) throw badRequest("That student is not registered for this college", 404);
  return member;
}

const editableEvents = (events) =>
  events.map((e) => ({ sportId: e.sportId, eventId: e.eventId, eventGender: e.eventGender, isReserve: Boolean(e.isReserve) }));

/** Adds an existing student, or a brand-new one, to a college's team. */
export async function addToTeam({ iiitCode, sportId, gender, studentId, newStudent, isReserve = false }) {
  assertTeamSport(sportId, gender);
  const teamEvent = { sportId, eventId: TEAM_EVENT_ID, eventGender: gender, isReserve: Boolean(isReserve) };

  if (studentId != null) {
    const member = await loadMember(iiitCode, studentId);
    if (member.events.some(inTeam(sportId, gender))) throw badRequest(`${member.studentName} is already in this team`, 409);
    const result = await updateStudentMember(member.id, {
      name: member.studentName,
      rollNumber: member.rollNumber,
      events: [...editableEvents(member.events), teamEvent],
    });
    return { student: result.student, warnings: result.warnings || [], created: false };
  }

  if (!newStudent) throw badRequest("Choose a student or enter a new one");
  const result = await createStudentMember(iiitCode, {
    name: newStudent.name,
    rollNumber: newStudent.rollNumber,
    gender, // a men's/women's team member has that gender
    events: [teamEvent],
  });
  return { student: result.student, warnings: result.warnings || [], created: true };
}

/** Takes a student off a college's team (they stay registered for their other events). */
export async function removeFromTeam({ iiitCode, sportId, gender, studentId }) {
  assertTeamSport(sportId, gender);
  const member = await loadMember(iiitCode, studentId);
  if (!member.events.some(inTeam(sportId, gender))) throw badRequest(`${member.studentName} is not in this team`, 409);
  const remaining = member.events.filter((e) => !inTeam(sportId, gender)(e));
  if (remaining.length === 0) {
    throw badRequest(
      `This is ${member.studentName}'s only event, so they can't be removed from it here. Add their correct event first, or ask the organisers to withdraw them.`,
      409
    );
  }
  const result = await updateStudentMember(member.id, {
    name: member.studentName,
    rollNumber: member.rollNumber,
    events: editableEvents(remaining),
  });
  return { student: result.student, warnings: result.warnings || [] };
}

/** Corrects a student's name and/or roll number. */
export async function updateIdentity({ iiitCode, studentId, name, rollNumber }) {
  const member = await loadMember(iiitCode, studentId);
  const result = await updateStudentMember(member.id, {
    name: name ?? member.studentName,
    rollNumber: rollNumber ?? member.rollNumber,
    events: editableEvents(member.events),
  });
  return { student: result.student, warnings: result.warnings || [] };
}

/**
 * Read-only snapshot for the live-scores app's own copy: every college's
 * students with their events and desk check-in, plus the rulebook limits the
 * app needs to check per-match line-up changes. Nothing is written.
 */
export async function exportForLivescore() {
  const regs = await getDb()
    .select({ iiitCode: registrations.iiitCode })
    .from(registrations)
    .where(inArray(registrations.status, ["payment_pending", "submitted"]));
  const colleges = [];
  for (const { iiitCode } of regs) {
    const data = await getInstituteMembersForEdit(iiitCode);
    colleges.push({
      iiitCode: data.registration.iiitCode,
      iiitName: data.registration.iiitName,
      students: data.students.map((m) => ({
        id: m.id,
        name: m.studentName,
        rollNumber: m.rollNumber,
        gender: m.studentGender,
        checkedIn: Boolean(m.checkedIn),
        events: m.events.map((e) => ({ sportId: e.sportId, eventId: e.eventId, eventGender: e.eventGender, isReserve: Boolean(e.isReserve) })),
      })),
    });
  }
  const teamLimits = {};
  for (const [id, sport] of Object.entries(SPORTS_CONFIG)) {
    if (sport.teamLimits) teamLimits[id] = sport.teamLimits;
  }
  return {
    exportedAt: new Date().toISOString(),
    rules: {
      teamLimits,
      maxNormalSportsPerStudent: GLOBAL_RULES.MAX_NORMAL_SPORTS_PER_STUDENT,
      exemptSports: GLOBAL_RULES.EXEMPT_SPORTS_FROM_2_SPORT_LIMIT,
    },
    colleges,
  };
}
