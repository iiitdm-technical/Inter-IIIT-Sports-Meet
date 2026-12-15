import test from "node:test";
import assert from "node:assert/strict";
import {
  prepareStudentSearchIndex,
  filterAndRankStudents,
  computeCheckInSummary,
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

test("meal choice syncs through status updates and is counted only for checked-in students", () => {
  const withMeal = applyStatusUpdates(SAMPLE, [
    { id: SAMPLE[0].id, checkedIn: true, checkedInAt: "2026-12-19T04:00:00.000Z", checkedInBy: "desk1", foodPreference: "veg" },
  ]);
  assert.equal(withMeal.find((s) => s.id === SAMPLE[0].id).foodPreference, "veg");

  // A meal change alone (same check-in time and desk) is still applied.
  const changed = applyStatusUpdates(withMeal, [
    { id: SAMPLE[0].id, checkedIn: true, checkedInAt: "2026-12-19T04:00:00.000Z", checkedInBy: "desk1", foodPreference: "nonveg" },
  ]);
  assert.notEqual(changed, withMeal);
  assert.equal(changed.find((s) => s.id === SAMPLE[0].id).foodPreference, "nonveg");

  // Removing the check-in clears the meal.
  const removed = applyStatusUpdates(changed, [
    { id: SAMPLE[0].id, checkedIn: false, checkedInAt: null, checkedInBy: null, foodPreference: null },
  ]);
  assert.equal(removed.find((s) => s.id === SAMPLE[0].id).foodPreference, null);

  const summary = computeCheckInSummary(changed);
  const checkedWithMeal = changed.filter((s) => s.checkedIn);
  assert.equal(summary.veg + summary.nonVeg <= summary.checkedIn, true);
  assert.equal(summary.nonVeg, checkedWithMeal.filter((s) => s.foodPreference === "nonveg").length);
  assert.equal(summary.veg, checkedWithMeal.filter((s) => s.foodPreference === "veg").length);
});
