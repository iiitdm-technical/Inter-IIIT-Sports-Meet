import test from "node:test";
import assert from "node:assert/strict";
import { SPORTS_CONFIG } from "../src/lib/sports/config.js";

// Mirrors assertTeamSport in src/lib/livescore/rosters.js: every head-to-head
// sport in the live-scores app must be a "team" sport registered per gender.
const LIVESCORE_VERSUS = {
  badminton: ["M", "F"], basketball: ["M", "F"], carrom: ["M", "F"], cricket: ["M"], football: ["M"],
  handball: ["M", "F"], kabaddi: ["M", "F"], kho_kho: ["M", "F"], lawn_tennis: ["M", "F"],
  table_tennis: ["M", "F"], tug_of_war: ["M", "F"], volleyball: ["M", "F"],
};

test("every live-scores head-to-head sport maps to a registered team event", () => {
  for (const [sportId, genders] of Object.entries(LIVESCORE_VERSUS)) {
    const sport = SPORTS_CONFIG[sportId];
    assert.ok(sport, `${sportId} missing from SPORTS_CONFIG`);
    assert.equal(sport.type, "team", `${sportId} should be a team sport`);
    for (const g of genders) assert.ok(sport.genders.includes(g), `${sportId} should have a ${g} team`);
  }
});
