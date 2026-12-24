import { db } from "@/db";
import { users } from "@/db/schema";
import { and, eq, or, sql } from "drizzle-orm";
import { verifyQrToken } from "@/lib/qr-token";
import { getStaffBypassNickname } from "@/lib/staff-bypass";
import { DEFAULT_FACULTY } from "@/lib/faculties";

export class UsersService {
  /**
   * Resolves a student profile from a QR scan token.
   * Accepts HMAC-signed 5-minute tokens (from the Digital ID page) or legacy
   * static qrToken / user ID (used for manual check-in fallback).
   */
  static async resolveStudentByToken(token: string) {
    const userId = verifyQrToken(token);
    if (userId) {
      const found = await db.query.users.findFirst({
        where: eq(users.id, userId),
        with: { house: true },
      });
      if (found) return found;
    }

    // Legacy: static qrToken UUID or direct user ID (manual search → confirm flow)
    return db.query.users.findFirst({
      where: or(eq(users.qrToken, token), eq(users.id, token)),
      with: { house: true },
    });
  }

  /**
   * Validates if a user has admin permissions
   */
  static async isAdmin(userId: string): Promise<boolean> {
    const user = await db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: {
        role: true,
      },
    });
    return user?.role === "admin";
  }

  /**
   * General lookup of a user by ID
   */
  static async getUserById(userId: string) {
    return await db.query.users.findFirst({
      where: eq(users.id, userId),
    });
  }

  /**
   * Auto-provisions a staff account listed in the onboarding bypass list so it
   * never has to fill in the student onboarding form. Sets ONLY a nickname (no
   * studentId/major/medical/PDPA data), and the `staff` role —
   * then flips profileCompleted so proxy + onboarding stop redirecting them.
   *
   * Idempotent and race-safe: the update only fires while profileCompleted is
   * still false (a WHERE guard), so concurrent first-visits can't stomp
   * data. Returns true when this call performed the provisioning,
   * false if the email isn't on the list or the account was already provisioned.
   */
  static async provisionStaffBypass(userId: string, email: string | null | undefined): Promise<boolean> {
    const nickname = getStaffBypassNickname(email);
    if (!nickname) return false;

    // Staff on the bypass list belong to no participating faculty, so they get no house.
    const updated = await db
      .update(users)
      .set({
        // Initial state only: seed both name and nickname so they display as the
        // nickname out of the box. A staff user can later fill in a real profile
        // (PATCH /api/profile); role and house stay admin-only.
        name: nickname,
        nickname,
        role: "staff",
        roles: ["staff"],
        faculty: DEFAULT_FACULTY,
        profileCompleted: true,
        updatedAt: new Date(),
      })
      .where(and(eq(users.id, userId), eq(users.profileCompleted, false)))
      .returning({ id: users.id });

    return updated.length > 0;
  }
}
