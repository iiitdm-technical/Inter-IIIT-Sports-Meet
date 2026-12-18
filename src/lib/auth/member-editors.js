/**
 * Check-in desk accounts that may also use the Edit Members tab.
 * Admins always can. Override with MEMBER_EDITOR_ACCOUNTS (comma-separated usernames).
 */
const DEFAULT_MEMBER_EDITORS = "rnr5";

function memberEditorUsernames() {
  return new Set(
    (process.env.MEMBER_EDITOR_ACCOUNTS ?? DEFAULT_MEMBER_EDITORS)
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function canEditMembers(session) {
  if (!session) return false;
  if (session.role === "admin") return true;
  return session.role === "checkin" && memberEditorUsernames().has(String(session.username).toLowerCase());
}

/** requireAuth-style guard for the Edit Members APIs. */
export function assertCanEditMembers(session) {
  if (!canEditMembers(session)) {
    const error = new Error("Forbidden. You do not have permission to perform this action.");
    error.statusCode = 403;
    throw error;
  }
  return session;
}
