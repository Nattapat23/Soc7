import { auth } from "@/auth";
import { db } from "@/db";
import { NextResponse } from "next/server";
import { HOUSE_IDS } from "@/lib/faculties";
import { effectiveRoles, isGlobalRegistrationPosition } from "@/lib/admin-access";

export async function GET() {
  try {
    const session = await auth();
    const isAdminRole = ["super_admin", "admin", "registration", "organizer"].includes(session?.user?.role || "")
      || isGlobalRegistrationPosition(effectiveRoles(session?.user?.role, session?.user?.roles), session?.user?.smoPosition, session?.user?.anusmoPosition);
    if (!session?.user || !isAdminRole) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // The 28 (faculty × colour) houses, ordered for a stable UI (retired rows are hidden).
    const list = await db.query.houses.findMany({
      where: (houses, { inArray }) => inArray(houses.id, HOUSE_IDS),
      columns: {
        id: true,
        name: true,
        color: true,
        points: true,
        faculty: true,
      },
      orderBy: (houses, { asc }) => [asc(houses.faculty), asc(houses.colorGroup)],
    });

    return NextResponse.json(list);
  } catch (error) {
    console.error("Failed to fetch houses:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
