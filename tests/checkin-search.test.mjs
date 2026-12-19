import test from "node:test";
import assert from "node:assert/strict";
import {
  prepareStudentSearchIndex,
  filterAndRankStudents,
  computeCheckInSummary,
  computeSportOptions,
  applyStatusUpdates,
} from "../src/lib/admin/checkin-search.js";

const SAMPLE = prepareStudentSearchIndex([
  {
    id: 1,
    iiitCode: "iiita",
    iiitName: "IIIT Allahabad",
    rollNumber: "IIB2023042",
    studentName: "Aarav Sharma",
    studentGender: "M",
    checkedIn: false,
    checkedInAt: null,
    checkedInBy: null,
    events: [{ sportId: "badminton", eventId: "team", eventGender: "M", isReserve: false }],
  },
  {
    id: 2,
    iiitCode: "iiita",
    iiitName: "IIIT Allahabad",
    rollNumber: "IIT2023108",
    studentName: "Priya Verma",
    studentGender: "F",
    checkedIn: true,
    checkedInAt: "2026-12-19T08:15:00.000Z",
    checkedInBy: "desk1",
    events: [{ sportId: "athletics", eventId: "100m", eventGender: "F", isReserve: false }],
  },
  {
    id: 3,
    iiitCode: "iiitdm",
    iiitName: "IIITDM Kancheepuram",
    rollNumber: "CS23B1042",
    studentName: "Rohan Sharma",
    studentGender: "M",
    checkedIn: true,
    checkedInAt: "2026-12-19T09:30:00.000Z",
    checkedInBy: "desk2",
    events: [{ sportId: "basketball", eventId: "team", eventGender: "M", isReserve: false }],
  },
]);

test("ranks exact and suffix roll number matches ahead of name matches", () => {
  const { rows } = filterAndRankStudents(SAMPLE, { query: "042" });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.id), [1, 3]);

  const exact = filterAndRankStudents(SAMPLE, { query: "CS23B1042" });
  assert.equal(exact.rows.length, 1);
  assert.equal(exact.rows[0].id, 3);
});

test("supports multi-token search across name, roll number, institute, and sport", () => {
  const byNameAndIiit = filterAndRankStudents(SAMPLE, { query: "sharma kancheepuram" });
  assert.deepEqual(byNameAndIiit.rows.map((r) => r.id), [3]);

  const bySport = filterAndRankStudents(SAMPLE, { query: "badminton" });
  assert.deepEqual(bySport.rows.map((r) => r.id), [1]);
});

test("filters by sport within an institute and gender", () => {
  const ids = (filters) => filterAndRankStudents(SAMPLE, filters).rows.map((r) => r.id);
  assert.deepEqual(ids({ sport: "badminton" }), [1]);
  assert.deepEqual(ids({ iiit: "iiita", sport: "badminton", gender: "M" }), [1]);
  assert.deepEqual(ids({ iiit: "iiita", sport: "badminton", gender: "F" }), []);
  assert.deepEqual(ids({ iiit: "iiitdm", sport: "badminton" }), []);
});

test("counts each player once per sport within the chosen scope", () => {
  const multi = [...SAMPLE, {
    ...SAMPLE[1],
    id: 4,
    events: [
      { sportId: "athletics", eventId: "100m", eventGender: "F" },
      { sportId: "athletics", eventId: "200m", eventGender: "F" },
    ],
  }];
  const counts = (scope) => Object.fromEntries(computeSportOptions(multi, scope).map((o) => [o.sportId, o.count]));
  assert.deepEqual(counts(), { athletics: 2, badminton: 1, basketball: 1 });
  assert.deepEqual(counts({ iiit: "iiita", gender: "F" }), { athletics: 2, badminton: 0, basketball: 0 });
});

test("computes live status counts independent of active status tab", () => {
  const res = filterAndRankStudents(SAMPLE, { iiit: "iiita", status: "pending" });
  assert.deepEqual(res.rows.map((r) => r.id), [1]);
  assert.deepEqual(res.counts, { all: 2, pending: 1, checkedIn: 1 });
});

test("sorts by recent check-in timestamp descending", () => {
  const res = filterAndRankStudents(SAMPLE, { sort: "recent" });
  assert.deepEqual(res.rows.map((r) => r.id), [3, 2, 1]);
});

test("computes overall and per-institute check-in summary", () => {
  const summary = computeCheckInSummary(SAMPLE);
  assert.equal(summary.total, 3);
  assert.equal(summary.checkedIn, 2);
  assert.equal(summary.pending, 1);
  assert.equal(summary.percent, 67);
  assert.equal(summary.boysTotal, 2);
  assert.equal(summary.boysCheckedIn, 1);
  assert.equal(summary.girlsTotal, 1);
  assert.equal(summary.girlsCheckedIn, 1);
  assert.equal(summary.institutes.length, 2);
  assert.deepEqual(summary.institutes[0], {
    iiitCode: "iiita",
    iiitName: "IIIT Allahabad",
    total: 2,
    checkedIn: 1,
    pending: 1,
  });
});

test("applyStatusUpdates merges check-ins and removals and preserves reference on no-op", () => {
  const same = applyStatusUpdates(SAMPLE, [
    { id: 2, checkedIn: true, checkedInAt: "2026-12-19T08:15:00.000Z", checkedInBy: "desk1" },
  ]);
  assert.equal(same, SAMPLE);

  const updated = applyStatusUpdates(SAMPLE, [
    { id: 1, checkedIn: true, checkedInAt: "2026-12-19T10:00:00.000Z", checkedInBy: "desk3" },
    { id: 2, checkedIn: false, checkedInAt: null, checkedInBy: null },
  ]);
  assert.notEqual(updated, SAMPLE);
  assert.equal(updated[0].checkedIn, true);
  assert.equal(updated[0].checkedInBy, "desk3");
  assert.equal(updated[1].checkedIn, false);
  assert.equal(updated[1].checkedInAt, null);
});
