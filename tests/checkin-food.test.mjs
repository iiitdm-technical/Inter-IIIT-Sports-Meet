import test from "node:test";
import assert from "node:assert/strict";
import { FOOD_PREFERENCES, foodLabel, isFoodPreference } from "../src/lib/checkin/food.js";

test("only veg and non-veg are accepted meal choices", () => {
  assert.deepEqual(FOOD_PREFERENCES, ["veg", "nonveg"]);
  assert.equal(isFoodPreference("veg"), true);
  assert.equal(isFoodPreference("nonveg"), true);
  for (const bad of [undefined, null, "", "Veg", "non-veg", "jain", 1]) assert.equal(isFoodPreference(bad), false, String(bad));
});

test("meal labels for the desk and exports", () => {
  assert.equal(foodLabel("veg"), "Veg");
  assert.equal(foodLabel("nonveg"), "Non-veg");
  assert.equal(foodLabel(null), "");
});

test("check-in and meal changes are refused without a valid meal, before touching the database", async () => {
  const { checkInStudent, setStudentFoodPreference } = await import("../src/lib/admin/service.js");
  for (const food of [undefined, "", "jain"]) {
    await assert.rejects(checkInStudent(1, "desk1", { foodPreference: food }), { statusCode: 400, message: /Veg or Non-veg/ });
    await assert.rejects(setStudentFoodPreference(1, food), { statusCode: 400 });
  }
});
