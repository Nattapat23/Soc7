import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthorizedActiveCamtSync } from "@/lib/integration-auth";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { verifyCrossAppQrToken } from "@/lib/qr-token";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { AuditService } from "@/modules/audit/audit.service";
import { SYNC_ACTOR_ID } from "@/modules/integrations/activecamt-sync.service";

export const dynamic = "force-dynamic";

const querySchema = z.object({ token: z.string().min(1) });

const MEDICAL_FIELDS = [
  "chronicDiseases", "medicalHistory", "drugAllergies", "foodAllergies",
  "dietaryRestrictions", "faintingHistory", "emergencyMedication", "emergencyContacts",
] as const;

// GET /api/integrations/activecamt/profile?token=... — ActiveCAMT calls this
// when ITS OWN scanner resolves a cross-app QR (a student who generated their
// QR on songsue but is being scanned on ActiveCAMT — see qr-token.ts's
// signCrossAppQrToken and UsersService.resolveStudentByToken) to an email it
// has no local account for yet. `token` is the cross-app sub-token exactly as
// scanned, re-verified here via verifyCrossAppQrToken — this endpoint is
// deliberately NOT keyed by a bare email, because that would let anyone
// holding ACTIVECAMT_SYNC_SECRET dump any student's medical/emergency detail
// by guessing addresses (also an email-enumeration oracle via 200 vs 404).
// Requiring the signed, time-boxed token means a caller needs an actual live
// student QR, not just an email. Lets ActiveCAMT auto-create a minimal
// account from this profile, the same PDPA tradeoff every other sync
// direction here already makes (identity + medical/emergency fields written;
// consent stays unset until the student uses ActiveCAMT itself — see
// SongsueSyncService.upsertSyncedUser's doc comment on the ActiveCAMT side).
// Every read is audit-logged (field names only, PDPA: never raw values).
export async function GET(req: Request) {
  if (!isAuthorizedActiveCamtSync(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const ip = getClientIp(req);
  const limiter = await rateLimit(ip, 300, 60000);
  if (!limiter.success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({ token: url.searchParams.get("token") });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid token" }, { status: 400 });
  }

  const email = verifyCrossAppQrToken(parsed.data.token);
  if (!email) {
    return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
  }

  const user = await db.query.users.findFirst({
    where: eq(users.email, email),
    columns: {
      id: true,
      email: true, studentId: true, name: true, prefix: true, faculty: true, major: true,
      phone: true, nickname: true, image: true, religion: true, contactChannels: true,
      chronicDiseases: true, medicalHistory: true, drugAllergies: true, foodAllergies: true,
      dietaryRestrictions: true, faintingHistory: true, emergencyMedication: true, emergencyContacts: true,
    },
  });
  if (!user) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const flaggedMedicalFields = MEDICAL_FIELDS.filter((field) => {
    const value = user[field];
    return Array.isArray(value) ? value.length > 0 : Boolean(value);
  });
  if (flaggedMedicalFields.length > 0) {
    await AuditService.logAction({
      actorId: SYNC_ACTOR_ID,
      targetId: user.id,
      action: `ActiveCAMT cross-app profile sync read medical/emergency fields [${flaggedMedicalFields.join(", ")}]`,
      ipAddress: ip,
    });
  }

  const { id: _id, ...profile } = user;
  return NextResponse.json(profile);
}
