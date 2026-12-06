// Staff onboarding bypass list.
//
// Accounts listed here skip the student onboarding form entirely (no studentId,
// major, medical info, emergency contacts or PDPA step). On their first visit to
// /onboarding they are auto-provisioned as `staff` with ONLY a nickname, and are
// dropped into the house with the fewest STAFF members (students are not counted),
// so staff stay balanced across houses independently of the student population
// (see HousesService.pickBalancedHouseIdForStaff / UsersService.provisionStaffBypass).
//
// To add someone: add `"<lowercased-email>": "<nickname>"`. Keys MUST be
// lowercase — getStaffBypassNickname() lowercases the incoming email before
// looking it up.
const STAFF_BYPASS: Record<string, string> = {
  // e.g. "someone@example.com": "nickname",
};

/**
 * Returns the staff nickname for a bypass-listed email, or null if the email is
 * not on the list. Case-insensitive.
 */
export function getStaffBypassNickname(email: string | null | undefined): string | null {
  if (!email) return null;
  return STAFF_BYPASS[email.trim().toLowerCase()] ?? null;
}

/** True if the email belongs to a staff account that bypasses onboarding. */
export function isStaffBypassEmail(email: string | null | undefined): boolean {
  return getStaffBypassNickname(email) !== null;
}
