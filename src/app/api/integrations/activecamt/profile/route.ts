import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthorizedActiveCamtSync } from "@/lib/integration-auth";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const querySchema = z.object({ email: z.string().email() });

// GET /api/integrations/activecamt/profile?email=... — ActiveCAMT calls this
// when ITS OWN scanner resolves a cross-app QR (a student who generated their
// QR on songsue but is being scanned on ActiveCAMT — see qr-token.ts's
// signCrossAppQrToken and UsersService.resolveStudentByToken) to an email it
// has no local account for yet. Lets ActiveCAMT auto-create a minimal account
// from this profile, the same PDPA tradeoff every other sync direction here
// already makes (identity + medical/emergency fields written; consent stays
// unset until the student uses ActiveCAMT itself — see
// SongsueSyncService.upsertSyncedUser's doc comment on the ActiveCAMT side).
// 404 if songsue doesn't know this email either (genuinely unknown to both apps).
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
  const parsed = querySchema.safeParse({ email: url.searchParams.get("email") });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  }

  const user = await db.query.users.findFirst({
    where: eq(users.email, parsed.data.email.toLowerCase()),
    columns: {
      email: true, studentId: true, name: true, prefix: true, faculty: true, major: true,
      phone: true, nickname: true, image: true, religion: true, contactChannels: true,
      chronicDiseases: true, medicalHistory: true, drugAllergies: true, foodAllergies: true,
      dietaryRestrictions: true, faintingHistory: true, emergencyMedication: true, emergencyContacts: true,
    },
  });
  if (!user) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json(user);
}
