import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertRegistrationOpen,
  getRegistrationClosesAt,
  isRegistrationDeadlineBypassed,
} from "../src/lib/registration/deadline.js";

function withEnv(overrides, fn) {
  const previous = {};
  for (const [key, value] of Object.entries(overrides)) {
    previous[key] = process.env[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

test("bypasses IIITDM Kancheepuram by default after REGISTRATION_CLOSES_AT", () => {
  withEnv(
    {
      REGISTRATION_CLOSES_AT: "2026-12-02T23:59:00+05:30",
      REGISTRATION_DEADLINE_BYPASS_IIITS: undefined,
    },
    () => {
      assert.equal(isRegistrationDeadlineBypassed("iiitdm-kancheepuram"), true);
      assert.equal(isRegistrationDeadlineBypassed(" IIITDM-Kancheepuram "), true);
      assert.equal(getRegistrationClosesAt("iiitdm-kancheepuram"), null);
      assert.doesNotThrow(() => assertRegistrationOpen("iiitdm-kancheepuram"));

      assert.equal(isRegistrationDeadlineBypassed("iiit-allahabad"), false);
      assert.ok(getRegistrationClosesAt("iiit-allahabad") instanceof Date);
      assert.throws(
        () => assertRegistrationOpen("iiit-allahabad"),
        (err) => err?.statusCode === 403 && /Registration closed on/i.test(err.message),
      );
      assert.throws(
        () => assertRegistrationOpen(),
        (err) => err?.statusCode === 403,
      );
    },
  );
});

test("supports custom REGISTRATION_DEADLINE_BYPASS_IIITS and disabling with empty string", () => {
  withEnv(
    {
      REGISTRATION_CLOSES_AT: "2026-12-02T23:59:00+05:30",
      REGISTRATION_DEADLINE_BYPASS_IIITS: "iiit-kota, iiitdm-kancheepuram",
    },
    () => {
      assert.doesNotThrow(() => assertRegistrationOpen("iiit-kota"));
      assert.doesNotThrow(() => assertRegistrationOpen("iiitdm-kancheepuram"));
      assert.throws(() => assertRegistrationOpen("iiit-allahabad"), (err) => err?.statusCode === 403);
    },
  );

  withEnv(
    {
      REGISTRATION_CLOSES_AT: "2026-12-02T23:59:00+05:30",
      REGISTRATION_DEADLINE_BYPASS_IIITS: "",
    },
    () => {
      assert.equal(isRegistrationDeadlineBypassed("iiitdm-kancheepuram"), false);
      assert.throws(
        () => assertRegistrationOpen("iiitdm-kancheepuram"),
        (err) => err?.statusCode === 403,
      );
    },
  );
});

test("allows all IIITs when REGISTRATION_CLOSES_AT is in the future or unset", () => {
  withEnv(
    {
      REGISTRATION_CLOSES_AT: new Date(Date.now() + 3600_000).toISOString(),
      REGISTRATION_DEADLINE_BYPASS_IIITS: undefined,
    },
    () => {
      assert.doesNotThrow(() => assertRegistrationOpen("iiit-allahabad"));
      assert.doesNotThrow(() => assertRegistrationOpen("iiitdm-kancheepuram"));
    },
  );

  withEnv(
    {
      REGISTRATION_CLOSES_AT: undefined,
      REGISTRATION_DEADLINE_BYPASS_IIITS: undefined,
    },
    () => {
      assert.equal(getRegistrationClosesAt("iiit-allahabad"), null);
      assert.doesNotThrow(() => assertRegistrationOpen("iiit-allahabad"));
    },
  );
});
