import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRosterOccupancy,
  computeStudentQuotas,
  evaluateSlotAvailability,
  getEditableSportsCatalog,
  validateMemberEdit,
  validateMemberRemoval,
  validateNewMember,
} from "../src/lib/admin/member-edit.js";

function sampleRoster() {
  const students = [
    { id: 1, rollNumber: "2023BCS001", name: "RAVI KUMAR", gender: "M" },
    { id: 2, rollNumber: "2023BCS002", name: "ARJUN NAIR", gender: "M" },
    { id: 3, rollNumber: "2023BCS003", name: "PRIYA SHARMA", gender: "F" },
    { id: 4, rollNumber: "2023BCS004", name: "ANANYA RAO", gender: "F" },
  ];
  const participations = [
    { studentId: 1, sportId: "table_tennis", eventId: "team", gender: "M", isReserve: false },
    { studentId: 2, sportId: "table_tennis", eventId: "team", gender: "M", isReserve: false },
    { studentId: 3, sportId: "table_tennis", eventId: "team", gender: "F", isReserve: false },
    { studentId: 4, sportId: "chess", eventId: "team", gender: "mixed", isReserve: false },
  ];
  return { students, participations };
}

test("normalizes name and roll number and allows valid edits", () => {
  const { students, participations } = sampleRoster();
  const result = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "  ravi   k. kumar ",
    nextRollNumber: "  2023 bcs 010 ",
    nextEvents: [
      { sportId: "table_tennis", eventId: "team", eventGender: "M", isReserve: false },
      { sportId: "badminton", eventId: "team", eventGender: "M", isReserve: false },
    ],
  });
  assert.equal(result.isValid, true);
  assert.equal(result.normalizedName, "RAVI K. KUMAR");
  assert.equal(result.normalizedRollNumber, "2023BCS010");
  assert.equal(result.normalizedEvents.length, 2);
  assert.deepEqual(result.warnings, []);
});

test("rejects duplicate roll number belonging to another student in the same IIIT", () => {
  const { students, participations } = sampleRoster();
  const result = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "RAVI KUMAR",
    nextRollNumber: "2023 bcs 002",
    nextEvents: [{ sportId: "table_tennis", eventId: "team", eventGender: "M", isReserve: false }],
  });
  assert.equal(result.isValid, false);
  assert.match(result.errors[0], /already assigned to ARJUN NAIR/i);
});

test("rejects leaving a member with zero events", () => {
  const { students, participations } = sampleRoster();
  const result = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "RAVI KUMAR",
    nextRollNumber: "2023BCS001",
    nextEvents: [],
  });
  assert.equal(result.isValid, false);
  assert.match(result.errors[0], /at least one sport or event/i);
});

test("enforces team size caps when squad is full", () => {
  // Table tennis Men max is 3
  const students = [
    { id: 1, rollNumber: "R1", name: "ONE", gender: "M" },
    { id: 2, rollNumber: "R2", name: "TWO", gender: "M" },
    { id: 3, rollNumber: "R3", name: "THREE", gender: "M" },
    { id: 4, rollNumber: "R4", name: "FOUR", gender: "M" },
  ];
  const participations = [
    { studentId: 1, sportId: "table_tennis", eventId: "team", gender: "M", isReserve: false },
    { studentId: 2, sportId: "table_tennis", eventId: "team", gender: "M", isReserve: false },
    { studentId: 3, sportId: "table_tennis", eventId: "team", gender: "M", isReserve: false },
    { studentId: 4, sportId: "badminton", eventId: "team", gender: "M", isReserve: false },
  ];

  const otherOcc = buildRosterOccupancy(students, participations, { excludeStudentId: 4 });
  const avail = evaluateSlotAvailability({
    studentGender: "M",
    currentEvents: [{ sportId: "badminton", eventId: "team", eventGender: "M", isReserve: false }],
    otherOccupancy: otherOcc,
    sportId: "table_tennis",
    eventGender: "M",
    eventId: "team",
  });
  assert.equal(avail.canAddMain, false);
  assert.match(avail.mainReason, /Full \(3\/3\)/);

  const serverCheck = validateMemberEdit({
    students,
    participations,
    targetStudentId: 4,
    nextName: "FOUR",
    nextRollNumber: "R4",
    nextEvents: [
      { sportId: "badminton", eventId: "team", eventGender: "M", isReserve: false },
      { sportId: "table_tennis", eventId: "team", eventGender: "M", isReserve: false },
    ],
  });
  assert.equal(serverCheck.isValid, false);
  assert.match(serverCheck.errors[0], /Squad size exceeded for Table Tennis/i);
});

test("enforces 2-normal-sport limit while allowing exempt sports (athletics, aquatics, powerlifting)", () => {
  const { students, participations } = sampleRoster();

  // Adding a 3rd normal sport fails
  const tooManyNormal = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "RAVI KUMAR",
    nextRollNumber: "2023BCS001",
    nextEvents: [
      { sportId: "table_tennis", eventId: "team", eventGender: "M", isReserve: false },
      { sportId: "badminton", eventId: "team", eventGender: "M", isReserve: false },
      { sportId: "cricket", eventId: "team", eventGender: "M", isReserve: false },
    ],
  });
  assert.equal(tooManyNormal.isValid, false);
  assert.match(tooManyNormal.errors[0], /Multi-sport rule violated/i);

  // Adding 2 normal + athletics + powerlifting succeeds
  const withExempt = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "RAVI KUMAR",
    nextRollNumber: "2023BCS001",
    nextEvents: [
      { sportId: "table_tennis", eventId: "team", eventGender: "M", isReserve: false },
      { sportId: "badminton", eventId: "team", eventGender: "M", isReserve: false },
      { sportId: "athletics", eventId: "100m", eventGender: "M", isReserve: false },
      { sportId: "powerlifting", eventId: "up_to_66kg", eventGender: "M", isReserve: false },
    ],
  });
  assert.equal(withExempt.isValid, true);
  const quotas = computeStudentQuotas(withExempt.normalizedEvents);
  assert.equal(quotas.normalSportsCount, 2);
  assert.equal(quotas.athleticsIndividualCount, 1);
});

test("allows temporarily under-filled relay during runner swap with a non-blocking warning", () => {
  const students = [
    { id: 1, rollNumber: "R1", name: "M1", gender: "M" },
    { id: 2, rollNumber: "R2", name: "M2", gender: "M" },
    { id: 3, rollNumber: "R3", name: "F1", gender: "F" },
    { id: 4, rollNumber: "R4", name: "F2", gender: "F" },
  ];
  const participations = [
    { studentId: 1, sportId: "athletics", eventId: "mixed_4x100m_relay", gender: "mixed", isReserve: false },
    { studentId: 1, sportId: "athletics", eventId: "100m", gender: "M", isReserve: false },
    { studentId: 2, sportId: "athletics", eventId: "mixed_4x100m_relay", gender: "mixed", isReserve: false },
    { studentId: 3, sportId: "athletics", eventId: "mixed_4x100m_relay", gender: "mixed", isReserve: false },
    { studentId: 4, sportId: "athletics", eventId: "mixed_4x100m_relay", gender: "mixed", isReserve: false },
  ];

  // Removing student 1 from the mixed relay drops it to 3/4 runners -> allowed with warning
  const result = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "M1",
    nextRollNumber: "R1",
    nextEvents: [{ sportId: "athletics", eventId: "100m", eventGender: "M", isReserve: false }],
  });
  assert.equal(result.isValid, true);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /needs all 4 runners/i);
});

test("catalog filters out incompatible gender sports (e.g. women cannot see men-only cricket/football)", () => {
  const catalog = getEditableSportsCatalog("F", [], {});
  const ids = catalog.map((s) => s.sportId);
  assert.equal(ids.includes("cricket"), false);
  assert.equal(ids.includes("football"), false);
  assert.equal(ids.includes("chess"), true);
  assert.equal(ids.includes("basketball"), true);
});

test("validateNewMember allows valid new student and normalizes identity", () => {
  const { students, participations } = sampleRoster();
  const result = validateNewMember({
    students,
    participations,
    name: "  karthik   menon ",
    rollNumber: " 2024 bcs 099 ",
    gender: "m",
    events: [{ sportId: "table_tennis", eventId: "team", eventGender: "M", isReserve: false }],
  });
  assert.equal(result.isValid, true);
  assert.equal(result.normalizedName, "KARTHIK MENON");
  assert.equal(result.normalizedRollNumber, "2024BCS099");
  assert.equal(result.normalizedGender, "M");
  assert.equal(result.normalizedEvents.length, 1);
});

test("validateNewMember rejects duplicate roll number and zero events", () => {
  const { students, participations } = sampleRoster();
  const dup = validateNewMember({
    students,
    participations,
    name: "NEW PERSON",
    rollNumber: "2023bcs001",
    gender: "M",
    events: [{ sportId: "cricket", eventId: "team", eventGender: "M", isReserve: false }],
  });
  assert.equal(dup.isValid, false);
  assert.match(dup.errors[0], /already assigned to RAVI KUMAR/i);

  const empty = validateNewMember({
    students,
    participations,
    name: "NEW PERSON",
    rollNumber: "2024BCS100",
    gender: "M",
    events: [],
  });
  assert.equal(empty.isValid, false);
  assert.match(empty.errors[0], /at least one sport or event/i);
});

test("validateNewMember enforces female contingent cap (50 women) and team limits", () => {
  const students = Array.from({ length: 50 }, (_, i) => ({
    id: i + 1,
    rollNumber: `F${String(i + 1).padStart(3, "0")}`,
    name: `PLAYER ${i + 1}`,
    gender: "F",
  }));
  const participations = students.map((s) => ({
    studentId: s.id,
    sportId: "athletics",
    eventId: "100m",
    gender: "F",
    isReserve: false,
  }));
  // Keep valid 100m count by giving only first 2 students 100m
  const validParticipations = participations.slice(0, 2);

  const overCap = validateNewMember({
    students,
    participations: validParticipations,
    name: "FIFTY FIRST",
    rollNumber: "F051",
    gender: "F",
    events: [{ sportId: "basketball", eventId: "team", eventGender: "F", isReserve: false }],
  });
  assert.equal(overCap.isValid, false);
  assert.match(overCap.errors[0], /Maximum women limit exceeded/i);
});

test("gender can be corrected when the events match the new gender", () => {
  const { students, participations } = sampleRoster();
  const result = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "RAVI KUMAR",
    nextRollNumber: "2023BCS001",
    nextGender: "F",
    nextEvents: [{ sportId: "table_tennis", eventId: "team", eventGender: "F", isReserve: false }],
  });
  assert.equal(result.isValid, true, result.errors.join("; "));
  assert.equal(result.normalizedGender, "F");
});

test("gender change keeps the old gender when not given", () => {
  const { students, participations } = sampleRoster();
  const result = validateMemberEdit({
    students,
    participations,
    targetStudentId: 3,
    nextName: "PRIYA SHARMA",
    nextRollNumber: "2023BCS003",
    nextEvents: [{ sportId: "table_tennis", eventId: "team", eventGender: "F", isReserve: false }],
  });
  assert.equal(result.isValid, true, result.errors.join("; "));
  assert.equal(result.normalizedGender, "F");
});

test("gender change is refused when an event no longer matches the student's gender", () => {
  const { students, participations } = sampleRoster();
  const result = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "RAVI KUMAR",
    nextRollNumber: "2023BCS001",
    nextGender: "F",
    nextEvents: [{ sportId: "table_tennis", eventId: "team", eventGender: "M", isReserve: false }],
  });
  assert.equal(result.isValid, false);
});

test("gender change is refused when the new gender's contingent cap is full", () => {
  const students = [{ id: 1, rollNumber: "R1", name: "A", gender: "M" }];
  const participations = [{ studentId: 1, sportId: "chess", eventId: "team", gender: "mixed", isReserve: false }];
  for (let i = 0; i < 50; i++) {
    students.push({ id: 100 + i, rollNumber: `F${i}`, name: `F ${i}`, gender: "F" });
    participations.push({ studentId: 100 + i, sportId: "athletics", eventId: "100m", gender: "F", isReserve: true });
  }
  const result = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "A",
    nextRollNumber: "R1",
    nextGender: "F",
    nextEvents: [{ sportId: "chess", eventId: "team", eventGender: "mixed", isReserve: false }],
  });
  assert.equal(result.isValid, false);
  assert.ok(result.errors.some((e) => /women limit/i.test(e)), result.errors.join("; "));
});

test("an invalid gender value is refused", () => {
  const { students, participations } = sampleRoster();
  const result = validateMemberEdit({
    students,
    participations,
    targetStudentId: 1,
    nextName: "RAVI KUMAR",
    nextRollNumber: "2023BCS001",
    nextGender: "X",
    nextEvents: [{ sportId: "table_tennis", eventId: "team", eventGender: "M", isReserve: false }],
  });
  assert.equal(result.isValid, false);
});

test("a member can be removed from a roster", () => {
  const { students, participations } = sampleRoster();
  const result = validateMemberRemoval({ students, participations, targetStudentId: 1 });
  assert.equal(result.isValid, true, result.errors.join("; "));
});

test("the last member of an IIIT and unknown members cannot be removed", () => {
  const students = [{ id: 1, rollNumber: "R1", name: "A", gender: "M" }];
  const only = validateMemberRemoval({ students, participations: [], targetStudentId: 1 });
  assert.equal(only.isValid, false);
  assert.match(only.errors[0], /only member/i);
  assert.equal(validateMemberRemoval({ students, participations: [], targetStudentId: 9 }).isValid, false);
});

test("removing a relay runner warns that the relay is short", () => {
  const students = [1, 2, 3, 4].map((id) => ({ id, rollNumber: `R${id}`, name: `RUNNER ${id}`, gender: "M" }));
  const participations = students.map((s) => ({
    studentId: s.id, sportId: "athletics", eventId: "4x100m_relay", gender: "M", isReserve: false,
  }));
  const result = validateMemberRemoval({ students, participations, targetStudentId: 1 });
  assert.equal(result.isValid, true);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /needs all 4 runners/i);
});
