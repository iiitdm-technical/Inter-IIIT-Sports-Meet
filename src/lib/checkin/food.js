/**
 * Meal choice recorded when a student is checked in at the registration desk.
 * Shared by the check-in API, the desk UI and the exports.
 */
export const FOOD_PREFERENCES = ["veg", "nonveg"];

export const FOOD_LABELS = { veg: "Veg", nonveg: "Non-veg" };

export function isFoodPreference(value) {
  return FOOD_PREFERENCES.includes(value);
}

/** "Veg", "Non-veg", or "" when not recorded. */
export function foodLabel(value) {
  return FOOD_LABELS[value] || "";
}
