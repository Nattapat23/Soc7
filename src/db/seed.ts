/**
 * Database Seed Script
 * Run with: npx tsx src/db/seed.ts
 *
 * Seeds the 28 houses (7 faculties × 4 colours) and the super admins.
 * Must be run once after the initial `npm run db:push`.
 */
import { db } from "./index";
import { houses, users } from "./schema";
import { eq } from "drizzle-orm";
import { assertDestructiveAllowed } from "./guard";
import { HOUSES } from "../lib/faculties";

// Super admins come from SUPER_ADMIN_EMAILS (comma-separated) — the same env var
// src/auth.ts uses to auto-promote on sign-in. Never hardcode addresses here.
const SUPER_ADMINS = (process.env.SUPER_ADMIN_EMAILS ?? "")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean)
  .map((email) => ({ email, name: "Super Admin" }));

async function seed() {
  assertDestructiveAllowed("db:seed (writes houses + super admins)");
  console.log("🌱 Seeding houses...");

  for (const house of HOUSES) {
    await db
      .insert(houses)
      .values({
        id: house.id,
        name: house.name,
        color: house.color,
        points: 0,
        faculty: house.faculty,
        colorGroup: house.colorGroup,
      })
      .onConflictDoUpdate({
        target: houses.id,
        // Never overwrite points on re-seed; only keep display/grouping in sync.
        set: { name: house.name, color: house.color, faculty: house.faculty, colorGroup: house.colorGroup }
      });
    console.log(`  ✅ House: ${house.faculty} / ${house.name}`);
  }

  console.log("🌱 Seeding super admins...");
  for (const admin of SUPER_ADMINS) {
    const existing = await db.query.users.findFirst({
      where: (u, { eq }) => eq(u.email, admin.email),
    });

    if (existing) {
      await db
        .update(users)
        .set({ role: "super_admin", profileCompleted: true })
        .where(eq(users.email, admin.email));
      console.log(`  ✅ Updated role to super_admin for: ${admin.email}`);
    } else {
      await db.insert(users).values({
        id: crypto.randomUUID(),
        name: admin.name,
        email: admin.email,
        role: "super_admin",
        profileCompleted: true,
        qrToken: crypto.randomUUID(),
      });
      console.log(`  ✅ Created new super_admin user: ${admin.email}`);
    }
  }

  console.log("✅ Seeding complete.");
  process.exit(0);
}

seed().catch((err) => {
  console.error("❌ Seeding failed:", err);
  process.exit(1);
});
