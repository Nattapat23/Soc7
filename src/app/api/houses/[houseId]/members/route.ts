import { auth } from "@/auth";
import { db } from "@/db";
import { houses, users } from "@/db/schema";
import { houseById, houseForFaculty } from "@/lib/faculties";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { effectiveRoles, isGlobalRegistrationPosition } from "@/lib/admin-access";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ houseId: string }> }
) {
  try {
    const meta = houseById((await params).houseId);
    if (!meta) {
      return NextResponse.json({ error: "House not found" }, { status: 404 });
    }

    // PDPA: a house roster exposes real student names — authenticated users only.
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Members are visible only to students of that same house. Read the viewer from
    // the DB rather than the session token, which can be stale. The URL is guessable,
    // so this guard is what enforces "own house only".
    const viewer = await db.query.users.findFirst({
      where: eq(users.id, session.user.id),
      columns: { houseId: true, faculty: true },
    });
    const isAdmin = ["super_admin", "admin", "registration", "organizer"].includes(session.user.role || "")
      || isGlobalRegistrationPosition(effectiveRoles(session.user.role, session.user.roles), session.user.smoPosition, session.user.anusmoPosition);
    const viewerHouse = houseById(viewer?.houseId) ?? houseForFaculty(viewer?.faculty);
    if (!isAdmin && viewerHouse?.id !== meta.id) {
      return NextResponse.json(
        { error: "Forbidden: you can only view your own house" },
        { status: 403 }
      );
    }

    const row = await db.query.houses.findFirst({
      where: eq(houses.id, meta.id),
      columns: { points: true },
    });
    const house = { id: meta.id, name: meta.name, color: meta.color, points: row?.points ?? 0 };

    const members = await db.query.users.findMany({
      where: and(eq(users.houseId, meta.id), eq(users.profileCompleted, true)),
      columns: {
        id: true,
        name: true,
        nickname: true,
        points: true,
      },
      // Deterministic tie-break: equal points sort by id so rows don't shuffle
      // between refreshes (matches the leaderboard ordering).
      orderBy: (users, { desc, asc }) => [desc(users.points), asc(users.id)],
    });

    return NextResponse.json(
      { house, members },
      {
        headers: {
          // Private: contains student PII and is auth-gated, so the shared CDN must
          // not store it. Per-browser caching only (mirrors /api/houses/individual).
          "Cache-Control": "private, max-age=30",
        },
      }
    );
  } catch (error) {
    console.error("Failed to fetch house members:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
