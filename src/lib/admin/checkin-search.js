import { getSportName } from "../registration/labels.js";

function normalizeCompact(str) {
  return String(str || "").toLowerCase().replace(/[\s\-_./]+/g, "");
}

/**
 * Precomputes lowercase search fields once per roster load so keystroke
 * filtering across 2,500+ students runs in ~1ms.
 */
export function prepareStudentSearchIndex(students) {
  if (!Array.isArray(students)) return [];
  return students.map((student) => {
    const nameLower = String(student.studentName || "").toLowerCase();
    const rollLower = String(student.rollNumber || "").toLowerCase();
    const rollCompact = normalizeCompact(student.rollNumber);
    const iiitNameLower = String(student.iiitName || "").toLowerCase();
    const iiitCodeLower = String(student.iiitCode || "").toLowerCase();
    const sportsSet = new Set();
    for (const ev of student.events || []) {
      if (ev.sportId) {
        sportsSet.add(ev.sportId.toLowerCase());
        sportsSet.add(getSportName(ev.sportId).toLowerCase());
      }
    }
    const sportsLower = Array.from(sportsSet).join(" ");
    const nameWords = nameLower.split(/\s+/).filter(Boolean);

    return {
      ...student,
      _search: {
        nameLower,
        nameWords,
        rollLower,
        rollCompact,
        iiitNameLower,
        iiitCodeLower,
        sportsLower,
      },
    };
  });
}

function scoreStudent(student, rawQuery, compactQuery, tokens) {
  const s = student._search;
  if (!s) return 0;

  let score = 0;

  // Every token must match at least one field.
  for (const token of tokens) {
    const tokenCompact = normalizeCompact(token);
    let tokenScore = 0;

    if (s.rollLower === token || (tokenCompact && s.rollCompact === tokenCompact)) {
      tokenScore = 300;
    } else if (s.rollLower.startsWith(token) || s.rollLower.endsWith(token)) {
      tokenScore = 220;
    } else if (s.rollLower.includes(token) || (tokenCompact && s.rollCompact.includes(tokenCompact))) {
      tokenScore = 160;
    } else if (s.nameWords.some((w) => w.startsWith(token))) {
      tokenScore = 180;
    } else if (s.nameLower.includes(token)) {
      tokenScore = 110;
    } else if (s.iiitCodeLower.includes(token) || s.iiitNameLower.includes(token)) {
      tokenScore = 45;
    } else if (s.sportsLower.includes(token)) {
      tokenScore = 30;
    } else {
      return -1;
    }

    score += tokenScore;
  }

  // Whole-query bonuses for exact/prefix/suffix matches.
  if (s.rollLower === rawQuery || (compactQuery && s.rollCompact === compactQuery)) {
    score += 1000;
  } else if (s.rollLower.startsWith(rawQuery) || s.rollLower.endsWith(rawQuery)) {
    score += 500;
  } else if (s.nameLower === rawQuery) {
    score += 600;
  } else if (s.nameLower.startsWith(rawQuery)) {
    score += 350;
  }

  return score;
}

/**
 * Filters and ranks indexed students in-memory, returning matching rows
 * plus live counts for status tabs (all / pending / checked_in).
 */
export function filterAndRankStudents(
  indexedStudents,
  { query = "", iiit = "", sport = "", status = "all", gender = "all", sort = "default" } = {},
) {
  const trimmed = String(query || "").trim().toLowerCase();
  const compactQuery = normalizeCompact(trimmed);
  const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];

  const matched = [];
  let totalMatching = 0;
  let checkedInMatching = 0;
  let pendingMatching = 0;

  for (const student of indexedStudents) {
    if (iiit && student.iiitCode !== iiit) continue;
    if (gender !== "all" && student.studentGender !== gender) continue;
    if (sport && !student.events?.some((ev) => ev.sportId === sport)) continue;

    let score = 0;
    if (tokens.length > 0) {
      score = scoreStudent(student, trimmed, compactQuery, tokens);
      if (score < 0) continue;
    }

    totalMatching += 1;
    if (student.checkedIn) checkedInMatching += 1;
    else pendingMatching += 1;

    if (status === "checked_in" && !student.checkedIn) continue;
    if (status === "pending" && student.checkedIn) continue;

    matched.push({ student, score });
  }

  if (tokens.length > 0 && sort !== "recent") {
    matched.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const iiitCmp = a.student.iiitName.localeCompare(b.student.iiitName);
      if (iiitCmp !== 0) return iiitCmp;
      return a.student.rollNumber.localeCompare(b.student.rollNumber);
    });
  } else if (sort === "recent") {
    matched.sort((a, b) => {
      const aTime = a.student.checkedInAt ? new Date(a.student.checkedInAt).getTime() : 0;
      const bTime = b.student.checkedInAt ? new Date(b.student.checkedInAt).getTime() : 0;
      if (bTime !== aTime) return bTime - aTime;
      const iiitCmp = a.student.iiitName.localeCompare(b.student.iiitName);
      if (iiitCmp !== 0) return iiitCmp;
      return a.student.rollNumber.localeCompare(b.student.rollNumber);
    });
  } else if (sort === "name") {
    matched.sort((a, b) => {
      const nameCmp = a.student.studentName.localeCompare(b.student.studentName);
      if (nameCmp !== 0) return nameCmp;
      return a.student.rollNumber.localeCompare(b.student.rollNumber);
    });
  }

  return {
    rows: matched.map((m) => m.student),
    counts: {
      all: totalMatching,
      pending: pendingMatching,
      checkedIn: checkedInMatching,
    },
  };
}

/**
 * Lists every sport in the roster with its player count for the chosen
 * institute and gender. A student in several events of a sport counts once.
 */
export function computeSportOptions(students, { iiit = "", gender = "all" } = {}) {
  const counts = new Map();
  for (const student of students) {
    const inScope =
      (!iiit || student.iiitCode === iiit) &&
      (gender === "all" || student.studentGender === gender);
    for (const sportId of new Set((student.events || []).map((ev) => ev.sportId))) {
      counts.set(sportId, (counts.get(sportId) || 0) + (inScope ? 1 : 0));
    }
  }
  return Array.from(counts, ([sportId, count]) => ({ sportId, name: getSportName(sportId), count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Computes per-institute and overall check-in progress directly from the cached roster.
 */
export function computeCheckInSummary(students) {
  const byIiit = new Map();
  let total = 0;
  let checkedIn = 0;
  let boysTotal = 0;
  let boysCheckedIn = 0;
  let girlsTotal = 0;
  let girlsCheckedIn = 0;

  for (const s of students) {
    total += 1;
    const isChecked = Boolean(s.checkedIn);
    if (isChecked) checkedIn += 1;
    if (s.studentGender === "F") {
      girlsTotal += 1;
      if (isChecked) girlsCheckedIn += 1;
    } else {
      boysTotal += 1;
      if (isChecked) boysCheckedIn += 1;
    }

    let entry = byIiit.get(s.iiitCode);
    if (!entry) {
      entry = {
        iiitCode: s.iiitCode,
        iiitName: s.iiitName,
        total: 0,
        checkedIn: 0,
        pending: 0,
      };
      byIiit.set(s.iiitCode, entry);
    }
    entry.total += 1;
    if (isChecked) entry.checkedIn += 1;
    else entry.pending += 1;
  }

  const institutes = Array.from(byIiit.values()).sort((a, b) =>
    a.iiitName.localeCompare(b.iiitName),
  );

  return {
    total,
    checkedIn,
    pending: total - checkedIn,
    percent: total > 0 ? Math.round((checkedIn / total) * 100) : 0,
    boysTotal,
    boysCheckedIn,
    girlsTotal,
    girlsCheckedIn,
    institutes,
  };
}

/**
 * Merges delta status updates into the indexed student roster.
 * Returns the original array reference if nothing actually changed.
 */
export function applyStatusUpdates(students, updates) {
  if (!Array.isArray(updates) || updates.length === 0) return students;
  const byId = new Map(updates.map((u) => [u.id, u]));
  let changed = false;

  const next = students.map((student) => {
    const update = byId.get(student.id);
    if (!update) return student;
    const nextChecked = Boolean(update.checkedIn);
    const nextAt = update.checkedInAt || null;
    const nextBy = update.checkedInBy || null;
    const hasVerify = "verifiedAt" in update || "verifiedBy" in update;
    const nextVAt = hasVerify ? update.verifiedAt || null : student.verifiedAt ?? null;
    const nextVBy = hasVerify ? update.verifiedBy || null : student.verifiedBy ?? null;
    if (
      student.checkedIn === nextChecked &&
      student.checkedInAt === nextAt &&
      student.checkedInBy === nextBy &&
      (student.verifiedAt ?? null) === nextVAt &&
      (student.verifiedBy ?? null) === nextVBy
    ) {
      return student;
    }
    changed = true;
    return {
      ...student,
      verifiedAt: nextVAt,
      verifiedBy: nextVBy,
      checkedIn: nextChecked,
      checkedInAt: nextAt,
      checkedInBy: nextBy,
    };
  });

  return changed ? next : students;
}
