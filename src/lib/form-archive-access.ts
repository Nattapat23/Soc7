import type { Session } from "next-auth";
import { effectiveRoles } from "@/lib/admin-access";
import { resolveFacultyViewScope, type FacultyViewScope } from "@/lib/faculty-scope";

// The form archive shows full respondent identity (name, student ID, phone,
// contact) for every form — including forms whose event was deleted — so it is
// limited to the same roles that always see identity in the live form viewer
// (FORM_MANAGER_ROLES / canSeeRespondentIdentity in form-access.ts).
export const FORM_ARCHIVE_ROLES = ["super_admin", "admin"] as const;

export function canViewFormArchive(roles: string[]): boolean {
  return roles.some((r) => (FORM_ARCHIVE_ROLES as readonly string[]).includes(r));
}

/**
 * Resolves the caller's archive access. Returns null when the caller may not
 * use the archive at all; otherwise their faculty scope (super_admin is global,
 * an admin sees only their own faculty's events).
 */
export function resolveFormArchiveAccess(
  session: Session | null
): { userId: string; scope: FacultyViewScope } | null {
  if (!session?.user?.id) return null;
  const roles = effectiveRoles(session.user.role, session.user.roles);
  if (!canViewFormArchive(roles)) return null;
  return { userId: session.user.id, scope: resolveFacultyViewScope(roles, session.user.faculty) };
}
