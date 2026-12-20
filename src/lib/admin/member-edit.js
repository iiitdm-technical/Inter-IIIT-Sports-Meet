import { GLOBAL_RULES, SPORTS_CONFIG, getSportConfig } from "../sports/config.js";
import { normalizeName, normalizeRoll } from "../registration/identity.js";
import { validateRegistrationRules } from "../validation/rules.js";

export function makeParticipationKey(sportId, eventId, gender) {
  return `${String(sportId).toLowerCase()}|${String(eventId).toLowerCase()}|${gender}`;
}

export function makeOccupancyKey(sportId, gender, eventId) {
  return `${String(sportId).toLowerCase()}_${gender}_${String(eventId).toLowerCase()}`;
}

/**
 * Returns the rulebook definition and limits for a (sportId, gender, eventId) slot.
 */
export function getSlotSpec(sportId, gender, eventId) {
  const sport = getSportConfig(sportId);
  if (!sport || !sport.genders.includes(gender)) return null;

  if (sport.type === "team") {
    if (eventId !== "team") return null;
    return {
      sport,
      sportId: sport.id,
      gender,
      eventId: "team",
      eventName: "Squad",
      maxMain: sport.teamLimits?.[gender] || 0,
      maxReserves: 0,
      isRelay: false,
      slotGenders: null,
      reserveGenders: null,
    };
  }

  if (sport.type === "combined_team") {
    if (eventId !== "team") return null;
    return {
      sport,
      sportId: sport.id,
      gender,
      eventId: "team",
      eventName: "Squad",
      maxMain: sport.teamLimits?.mixed || 4,
      maxReserves: 0,
      isRelay: false,
      slotGenders: null,
      reserveGenders: null,
    };
  }

  const event = sport.events?.[gender]?.find((item) => item.id === eventId);
  if (!event) return null;

  return {
    sport,
    sportId: sport.id,
    gender,
    eventId: event.id,
    eventName: event.name,
    maxMain: event.maxParticipants || 0,
    maxReserves: event.maxReserves || 0,
    isRelay: Boolean(event.isRelay),
    slotGenders: event.slotGenders || null,
    reserveGenders: event.reserveGenders || null,
  };
}

/**
 * Computes per-slot occupancy across an IIIT's roster.
 * Optionally excludes a single studentId so UI/validation can see remaining
 * capacity before applying that student's proposed events.
 */
export function buildRosterOccupancy(students, participations, { excludeStudentId = null } = {}) {
  const genderByStudentId = new Map(students.map((s) => [s.id, s.gender || s.studentGender]));
  const occupancy = {};

  for (const p of participations) {
    if (excludeStudentId != null && p.studentId === excludeStudentId) continue;
    const sportId = String(p.sportId).toLowerCase();
    const eventId = String(p.eventId).toLowerCase();
    const gender = p.eventGender || p.gender;
    const key = makeOccupancyKey(sportId, gender, eventId);
    if (!occupancy[key]) {
      occupancy[key] = {
        sportId,
        gender,
        eventId,
        mainCount: 0,
        reserveCount: 0,
        mainMale: 0,
        mainFemale: 0,
        reserveMale: 0,
        reserveFemale: 0,
      };
    }
    const slot = occupancy[key];
    const studentGender = genderByStudentId.get(p.studentId);
    if (p.isReserve) {
      slot.reserveCount += 1;
      if (studentGender === "M") slot.reserveMale += 1;
      else if (studentGender === "F") slot.reserveFemale += 1;
    } else {
      slot.mainCount += 1;
      if (studentGender === "M") slot.mainMale += 1;
      else if (studentGender === "F") slot.mainFemale += 1;
    }
  }

  return occupancy;
}

/**
 * Computes a single student's active quota usage from their events list.
 */
export function computeStudentQuotas(events) {
  const normalSports = new Set();
  const athleticsIndividual = new Set();
  const aquaticsIndividual = new Set();

  for (const ev of events) {
    const sportId = String(ev.sportId).toLowerCase();
    const eventId = String(ev.eventId).toLowerCase();
    const eventGender = ev.eventGender || ev.gender;

    if (sportId === "athletics") {
      const spec = getSlotSpec(sportId, eventGender, eventId);
      if (spec && !spec.isRelay) athleticsIndividual.add(eventId);
    } else if (sportId === "aquatics") {
      const spec = getSlotSpec(sportId, eventGender, eventId);
      if (spec && !spec.isRelay) aquaticsIndividual.add(eventId);
    } else if (sportId === "powerlifting") {
      // Exempt from the 2-sport cap
    } else {
      normalSports.add(sportId);
    }
  }

  return {
    normalSports: Array.from(normalSports),
    normalSportsCount: normalSports.size,
    maxNormalSports: GLOBAL_RULES.MAX_NORMAL_SPORTS_PER_STUDENT,
    athleticsIndividualCount: athleticsIndividual.size,
    maxAthleticsIndividual: GLOBAL_RULES.MAX_ATHLETICS_INDIVIDUAL_EVENTS,
    aquaticsIndividualCount: aquaticsIndividual.size,
    maxAquaticsIndividual: GLOBAL_RULES.MAX_AQUATICS_INDIVIDUAL_EVENTS,
  };
}

/**
 * Evaluates whether a student can add a specific (sportId, gender, eventId) as
 * main or reserve, given the IIIT's occupancy (excluding this student's own
 * entries) and the student's current draft events.
 */
export function evaluateSlotAvailability({
  studentGender,
  currentEvents,
  otherOccupancy,
  sportId,
  eventGender,
  eventId,
}) {
  const spec = getSlotSpec(sportId, eventGender, eventId);
  if (!spec) {
    return {
      spec: null,
      alreadyEntered: false,
      mainUsed: 0,
      maxMain: 0,
      reserveUsed: 0,
      maxReserves: 0,
      canAddMain: false,
      canAddReserve: false,
      mainReason: "Invalid sport or event",
      reserveReason: "Invalid sport or event",
    };
  }

  // Gender compatibility check
  if ((eventGender === "M" && studentGender !== "M") || (eventGender === "F" && studentGender !== "F")) {
    return {
      spec,
      alreadyEntered: false,
      mainUsed: 0,
      maxMain: spec.maxMain,
      reserveUsed: 0,
      maxReserves: spec.maxReserves,
      canAddMain: false,
      canAddReserve: false,
      mainReason: `Only for ${eventGender === "M" ? "Men" : "Women"}`,
      reserveReason: `Only for ${eventGender === "M" ? "Men" : "Women"}`,
    };
  }

  const key = makeOccupancyKey(spec.sportId, spec.gender, spec.eventId);
  const base = otherOccupancy[key] || {
    mainCount: 0,
    reserveCount: 0,
    mainMale: 0,
    mainFemale: 0,
    reserveMale: 0,
    reserveFemale: 0,
  };

  const alreadyEntered = currentEvents.some(
    (ev) =>
      String(ev.sportId).toLowerCase() === spec.sportId &&
      String(ev.eventId).toLowerCase() === spec.eventId
  );

  // Include this student's current entry in displayed occupancy if already entered
  const selfEntry = currentEvents.find(
    (ev) =>
      String(ev.sportId).toLowerCase() === spec.sportId &&
      String(ev.eventId).toLowerCase() === spec.eventId &&
      (ev.eventGender || ev.gender) === spec.gender
  );

  const mainUsed = base.mainCount + (selfEntry && !selfEntry.isReserve ? 1 : 0);
  const reserveUsed = base.reserveCount + (selfEntry && selfEntry.isReserve ? 1 : 0);

  if (alreadyEntered) {
    return {
      spec,
      alreadyEntered: true,
      mainUsed,
      maxMain: spec.maxMain,
      reserveUsed,
      maxReserves: spec.maxReserves,
      canAddMain: false,
      canAddReserve: false,
      mainReason: "Already entered",
      reserveReason: "Already entered",
    };
  }

  // Check per-student quotas
  const quotas = computeStudentQuotas(currentEvents);
  let quotaBlock = null;
  if (spec.sportId === "athletics") {
    if (!spec.isRelay && quotas.athleticsIndividualCount >= quotas.maxAthleticsIndividual) {
      quotaBlock = `Athletics limit reached (${quotas.athleticsIndividualCount}/${quotas.maxAthleticsIndividual})`;
    }
  } else if (spec.sportId === "aquatics") {
    if (!spec.isRelay && quotas.aquaticsIndividualCount >= quotas.maxAquaticsIndividual) {
      quotaBlock = `Aquatics limit reached (${quotas.aquaticsIndividualCount}/${quotas.maxAquaticsIndividual})`;
    }
  } else if (spec.sportId !== "powerlifting") {
    if (!quotas.normalSports.includes(spec.sportId) && quotas.normalSportsCount >= quotas.maxNormalSports) {
      quotaBlock = `2-sport limit reached (${quotas.normalSports.join(", ")})`;
    }
  }

  // Main slot check
  let mainReason = quotaBlock;
  if (!mainReason && base.mainCount >= spec.maxMain) {
    mainReason = `Full (${base.mainCount}/${spec.maxMain})`;
  }
  if (!mainReason && spec.slotGenders) {
    const allowedForGender = spec.slotGenders.filter((g) => g === studentGender).length;
    const usedForGender = studentGender === "M" ? base.mainMale : base.mainFemale;
    if (usedForGender >= allowedForGender) {
      mainReason = `${studentGender === "M" ? "Men" : "Women"} slots full (${usedForGender}/${allowedForGender})`;
    }
  }

  // Reserve slot check
  let reserveReason = spec.maxReserves > 0 ? quotaBlock : "No reserve slots";
  if (!reserveReason && base.reserveCount >= spec.maxReserves) {
    reserveReason = `Reserves full (${base.reserveCount}/${spec.maxReserves})`;
  }
  if (!reserveReason && spec.reserveGenders) {
    const allowedForGender = spec.reserveGenders.filter((g) => g === studentGender).length;
    const usedForGender = studentGender === "M" ? base.reserveMale : base.reserveFemale;
    if (usedForGender >= allowedForGender) {
      reserveReason = `${studentGender === "M" ? "Men" : "Women"} reserve full (${usedForGender}/${allowedForGender})`;
    }
  }

  return {
    spec,
    alreadyEntered: false,
    mainUsed,
    maxMain: spec.maxMain,
    reserveUsed,
    maxReserves: spec.maxReserves,
    canAddMain: !mainReason,
    canAddReserve: spec.maxReserves > 0 && !reserveReason,
    mainReason,
    reserveReason,
  };
}

/**
 * Lists all sports compatible with a student's gender, along with their events
 * and live occupancy / availability status.
 */
export function getEditableSportsCatalog(studentGender, currentEvents, otherOccupancy) {
  const catalog = [];

  for (const sport of Object.values(SPORTS_CONFIG)) {
    const compatibleGenders = sport.genders.filter((g) => g === studentGender || g === "mixed");
    if (compatibleGenders.length === 0) continue;

    const options = [];
    for (const eventGender of compatibleGenders) {
      if (sport.type === "team" || sport.type === "combined_team") {
        const availability = evaluateSlotAvailability({
          studentGender,
          currentEvents,
          otherOccupancy,
          sportId: sport.id,
          eventGender,
          eventId: "team",
        });
        options.push({
          sportId: sport.id,
          sportName: sport.name,
          eventId: "team",
          eventName: "Squad",
          eventGender,
          ...availability,
        });
      } else {
        for (const ev of sport.events?.[eventGender] || []) {
          const availability = evaluateSlotAvailability({
            studentGender,
            currentEvents,
            otherOccupancy,
            sportId: sport.id,
            eventGender,
            eventId: ev.id,
          });
          options.push({
            sportId: sport.id,
            sportName: sport.name,
            eventId: ev.id,
            eventName: ev.name,
            eventGender,
            ...availability,
          });
        }
      }
    }

    catalog.push({
      sportId: sport.id,
      sportName: sport.name,
      type: sport.type,
      isExemptFromSportLimit: Boolean(sport.isExemptFromSportLimit),
      options,
    });
  }

  return catalog;
}

const UNDERFILLED_RELAY_PATTERN = /needs all \d+ runners/i;

/**
 * Full server-side validator for editing a single member (name, rollNumber,
 * and sports/events) against their IIIT's entire locked roster.
 *
 * Strictly enforces every rulebook constraint (team sizes, event/reserve caps,
 * per-student sport/event limits, gender rules, mixed-relay splits, unique roll
 * numbers, and >= 1 event per student). Temporarily under-filled relays during
 * runner swaps are returned as non-blocking `warnings` so admins can swap one
 * runner out and another in.
 */
export function validateMemberEdit({
  students,
  participations,
  targetStudentId,
  nextName,
  nextRollNumber,
  nextEvents,
  nextGender,
}) {
  const errors = [];
  const warnings = [];

  const target = students.find((s) => s.id === targetStudentId);
  if (!target) {
    return {
      isValid: false,
      errors: ["Student not found in this IIIT's registration"],
      warnings: [],
    };
  }

  const normalizedName = normalizeName(nextName);
  const normalizedRollNumber = normalizeRoll(nextRollNumber);
  // Gender may be corrected too; the full roster check below re-applies the
  // 100-men / 50-women caps and the event gender rules for the new gender.
  const normalizedGender =
    nextGender == null || nextGender === "" ? target.gender : String(nextGender).trim().toUpperCase();

  if (!normalizedName) {
    errors.push("Student name is required.");
  } else if (normalizedName.length > 128) {
    errors.push("Student name must be 128 characters or fewer.");
  }

  if (!normalizedRollNumber) {
    errors.push("Roll number is required.");
  } else if (normalizedRollNumber.length > 64) {
    errors.push("Roll number must be 64 characters or fewer.");
  }

  if (normalizedGender !== "M" && normalizedGender !== "F") {
    errors.push("Gender must be M or F.");
  }

  // Check duplicate roll number within the same IIIT
  const duplicateRollStudent = students.find(
    (s) => s.id !== targetStudentId && normalizeRoll(s.rollNumber) === normalizedRollNumber
  );
  if (duplicateRollStudent) {
    errors.push(
      `Roll number ${normalizedRollNumber} is already assigned to ${duplicateRollStudent.name} in this IIIT.`
    );
  }

  if (!Array.isArray(nextEvents) || nextEvents.length === 0) {
    errors.push("A member must remain entered in at least one sport or event.");
  }

  if (errors.length > 0) {
    return {
      isValid: false,
      errors,
      warnings,
      normalizedName,
      normalizedRollNumber,
      normalizedGender,
    normalizedGender,
      normalizedEvents: [],
    };
  }

  // Normalize & deduplicate proposed events for the target student
  const seenEvents = new Set();
  const normalizedEvents = [];
  for (const ev of nextEvents) {
    const sportId = String(ev.sportId || "").trim().toLowerCase();
    const eventId = String(ev.eventId || "").trim().toLowerCase();
    const gender = String(ev.gender || ev.eventGender || "").trim();
    const isReserve = Boolean(ev.isReserve);

    const dupKey = `${sportId}|${eventId}`;
    if (seenEvents.has(dupKey)) {
      errors.push(`Duplicate entry for ${sportId} - ${eventId}.`);
      continue;
    }
    seenEvents.add(dupKey);
    normalizedEvents.push({ sportId, eventId, gender, isReserve });
  }

  if (errors.length > 0) {
    return {
      isValid: false,
      errors,
      warnings,
      normalizedName,
      normalizedRollNumber,
      normalizedGender,
    normalizedGender,
      normalizedEvents,
    };
  }

  // Rebuild full IIIT roster with the proposed changes and run the official rulebook validator
  const studentRollById = new Map();
  const nextRosterStudents = students.map((s) => {
    const roll = s.id === targetStudentId ? normalizedRollNumber : normalizeRoll(s.rollNumber);
    const name = s.id === targetStudentId ? normalizedName : normalizeName(s.name);
    studentRollById.set(s.id, roll);
    return {
      rollNumber: roll,
      name,
      gender: s.id === targetStudentId ? normalizedGender : s.gender,
    };
  });

  const nextRosterEntries = [];
  for (const p of participations) {
    if (p.studentId === targetStudentId) continue;
    nextRosterEntries.push({
      sportId: String(p.sportId).toLowerCase(),
      eventId: String(p.eventId).toLowerCase(),
      gender: p.eventGender || p.gender,
      rollNumber: studentRollById.get(p.studentId),
      isReserve: Boolean(p.isReserve),
    });
  }
  for (const ev of normalizedEvents) {
    nextRosterEntries.push({
      sportId: ev.sportId,
      eventId: ev.eventId,
      gender: ev.gender,
      rollNumber: normalizedRollNumber,
      isReserve: ev.isReserve,
    });
  }

  const ruleCheck = validateRegistrationRules({
    students: nextRosterStudents,
    entries: nextRosterEntries,
  });

  for (const msg of ruleCheck.errors) {
    if (UNDERFILLED_RELAY_PATTERN.test(msg)) {
      warnings.push(`${msg} Add another runner from this IIIT to complete the relay team.`);
    } else {
      errors.push(msg);
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    normalizedName,
    normalizedRollNumber,
    normalizedGender,
    normalizedEvents,
  };
}

/**
 * Full server-side validator for adding a brand-new member to an IIIT's locked
 * roster. Enforces the 150-student / 100-men / 50-women contingent caps, unique
 * roll number, gender validity, >= 1 event, and every sport/event/team limit.
 */
export function validateNewMember({
  students,
  participations,
  name,
  rollNumber,
  gender,
  events,
}) {
  const errors = [];
  const warnings = [];

  const normalizedName = normalizeName(name);
  const normalizedRollNumber = normalizeRoll(rollNumber);
  const normalizedGender = String(gender || "").trim().toUpperCase();

  if (!normalizedName) {
    errors.push("Student name is required.");
  } else if (normalizedName.length > 128) {
    errors.push("Student name must be 128 characters or fewer.");
  }

  if (!normalizedRollNumber) {
    errors.push("Roll number is required.");
  } else if (normalizedRollNumber.length > 64) {
    errors.push("Roll number must be 64 characters or fewer.");
  }

  if (normalizedGender !== "M" && normalizedGender !== "F") {
    errors.push("Gender must be M or F.");
  }

  const duplicateRollStudent = students.find(
    (s) => normalizeRoll(s.rollNumber) === normalizedRollNumber
  );
  if (duplicateRollStudent) {
    errors.push(
      `Roll number ${normalizedRollNumber} is already assigned to ${duplicateRollStudent.name} in this IIIT.`
    );
  }

  if (!Array.isArray(events) || events.length === 0) {
    errors.push("A new member must be entered in at least one sport or event.");
  }

  if (errors.length > 0) {
    return {
      isValid: false,
      errors,
      warnings,
      normalizedName,
      normalizedRollNumber,
      normalizedGender,
      normalizedEvents: [],
    };
  }

  const seenEvents = new Set();
  const normalizedEvents = [];
  for (const ev of events) {
    const sportId = String(ev.sportId || "").trim().toLowerCase();
    const eventId = String(ev.eventId || "").trim().toLowerCase();
    const eventGender = String(ev.gender || ev.eventGender || "").trim();
    const isReserve = Boolean(ev.isReserve);

    const dupKey = `${sportId}|${eventId}`;
    if (seenEvents.has(dupKey)) {
      errors.push(`Duplicate entry for ${sportId} - ${eventId}.`);
      continue;
    }
    seenEvents.add(dupKey);
    normalizedEvents.push({ sportId, eventId, gender: eventGender, isReserve });
  }

  if (errors.length > 0) {
    return {
      isValid: false,
      errors,
      warnings,
      normalizedName,
      normalizedRollNumber,
      normalizedGender,
      normalizedEvents,
    };
  }

  const studentRollById = new Map();
  const nextRosterStudents = students.map((s) => {
    const roll = normalizeRoll(s.rollNumber);
    studentRollById.set(s.id, roll);
    return {
      rollNumber: roll,
      name: normalizeName(s.name),
      gender: s.gender,
    };
  });
  nextRosterStudents.push({
    rollNumber: normalizedRollNumber,
    name: normalizedName,
    gender: normalizedGender,
  });

  const nextRosterEntries = participations.map((p) => ({
    sportId: String(p.sportId).toLowerCase(),
    eventId: String(p.eventId).toLowerCase(),
    gender: p.eventGender || p.gender,
    rollNumber: studentRollById.get(p.studentId),
    isReserve: Boolean(p.isReserve),
  }));
  for (const ev of normalizedEvents) {
    nextRosterEntries.push({
      sportId: ev.sportId,
      eventId: ev.eventId,
      gender: ev.gender,
      rollNumber: normalizedRollNumber,
      isReserve: ev.isReserve,
    });
  }

  const ruleCheck = validateRegistrationRules({
    students: nextRosterStudents,
    entries: nextRosterEntries,
  });

  for (const msg of ruleCheck.errors) {
    if (UNDERFILLED_RELAY_PATTERN.test(msg)) {
      warnings.push(`${msg} Add another runner from this IIIT to complete the relay team.`);
    } else {
      errors.push(msg);
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    normalizedName,
    normalizedRollNumber,
    normalizedGender,
    normalizedEvents,
  };
}

/** Relay teams left short of runners by a roster, as rule-check messages. */
function underfilledRelays(students, participations) {
  const rollById = new Map(students.map((s) => [s.id, normalizeRoll(s.rollNumber)]));
  const { errors } = validateRegistrationRules({
    students: students.map((s) => ({
      rollNumber: normalizeRoll(s.rollNumber),
      name: normalizeName(s.name),
      gender: s.gender,
    })),
    entries: participations.map((p) => ({
      sportId: String(p.sportId).toLowerCase(),
      eventId: String(p.eventId).toLowerCase(),
      gender: p.eventGender || p.gender,
      rollNumber: rollById.get(p.studentId),
      isReserve: Boolean(p.isReserve),
    })),
  });
  return errors.filter((msg) => UNDERFILLED_RELAY_PATTERN.test(msg));
}

/**
 * Checks removing a member from an IIIT's locked roster. Removing someone can
 * never break a maximum, so only the last member is refused (the registration
 * would be left empty). Relays this removal leaves short are warnings.
 */
export function validateMemberRemoval({ students, participations, targetStudentId }) {
  if (!students.some((s) => s.id === targetStudentId)) {
    return { isValid: false, errors: ["Student not found in this IIIT roster."], warnings: [] };
  }
  if (students.length === 1) {
    return {
      isValid: false,
      errors: ["This is the only member of this IIIT, so they cannot be deleted. Reopen the registration instead."],
      warnings: [],
    };
  }
  const before = new Set(underfilledRelays(students, participations));
  const warnings = underfilledRelays(
    students.filter((s) => s.id !== targetStudentId),
    participations.filter((p) => p.studentId !== targetStudentId)
  )
    .filter((msg) => !before.has(msg))
    .map((msg) => `${msg} Add another runner from this IIIT to complete the relay team.`);
  return { isValid: true, errors: [], warnings };
}
