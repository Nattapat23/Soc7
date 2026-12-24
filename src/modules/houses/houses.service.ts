import { db } from "@/db";
import { attendance, houses, scoreHistory, users } from "@/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { AuditService } from "../audit/audit.service";
import { COLORS, HOUSES, HOUSE_IDS } from "@/lib/faculties";

// Transaction-scoped advisory lock serializing house draws, so two simultaneous
// first check-ins can't both read the same least-full colour. Distinct from the audit
// and award lock keys.
const HOUSE_BALANCE_LOCK_KEY = 824517;

export class HousesService {
  /**
   * Draws a permanent house for a student who has none, at a check-in to `eventId`:
   * the colour with the fewest people at that event (all faculties together, event
   * staff not counted), then the fewest in the student's faculty, then at random.
   * No-op if the faculty doesn't participate or the student already has a house.
   */
  static async assignRandomHouse(userId: string, faculty: string | null | undefined, eventId: string): Promise<void> {
    const options = HOUSES.filter((h) => h.faculty === faculty);
    if (options.length === 0) return;

    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${HOUSE_BALANCE_LOCK_KEY})`);
      const atEvent = await tx
        .select({ color: houses.colorGroup, count: sql<number>`count(distinct ${users.id})::int` })
        .from(attendance)
        .innerJoin(users, eq(users.id, attendance.studentId))
        .innerJoin(houses, eq(houses.id, users.houseId))
        .where(and(
          eq(attendance.eventId, eventId),
          eq(attendance.status, "attended"),
          eq(attendance.isStaff, false),
          inArray(houses.id, HOUSE_IDS),
        ))
        .groupBy(houses.colorGroup);
      const inFaculty = await tx
        .select({ houseId: users.houseId, count: sql<number>`count(*)::int` })
        .from(users)
        .where(inArray(users.houseId, options.map((h) => h.id)))
        .groupBy(users.houseId);
      const eventCounts = new Map<string, number>(atEvent.map((r) => [r.color, r.count]));
      const facultyCounts = new Map(inFaculty.map((r) => [r.houseId, r.count]));
      const fewest = <T,>(items: T[], count: (item: T) => number) => {
        const min = Math.min(...items.map(count));
        return items.filter((item) => count(item) === min);
      };
      const candidates = fewest(
        fewest(options, (h) => eventCounts.get(h.colorGroup) ?? 0),
        (h) => facultyCounts.get(h.id) ?? 0,
      );
      const houseId = candidates[Math.floor(Math.random() * candidates.length)].id;
      await tx
        .update(users)
        .set({ houseId, updatedAt: new Date() })
        .where(and(eq(users.id, userId), isNull(users.houseId)));
    });
  }

  /**
   * Adjusts house points atomically inside a database transaction,
   * inserts a record into score history, and writes an audit log.
   */
  static async adjustHousePoints(params: {
    houseId: string;
    delta: number;
    reason: string;
    actorId?: string;
    ipAddress?: string;
    eventId?: string;
  }) {
    const { houseId, delta, reason, actorId, ipAddress, eventId } = params;

    const result = await db.transaction(async (tx) => {
      // 1. Update house points atomically
      await tx
        .update(houses)
        .set({
          points: sql`${houses.points} + ${delta}`,
        })
        .where(eq(houses.id, houseId));

      // 2. Log score history
      const [historyRecord] = await tx
        .insert(scoreHistory)
        .values({
          houseId,
          delta,
          reason,
          eventId: eventId || null,
          timestamp: new Date(),
        })
        .returning();

      // 3. Write Audit Log (decoupled call to AuditService)
      if (actorId) {
        await AuditService.logActionInternal(tx, {
          actorId,
          action: `Adjusted house ${houseId} points by ${delta}. Reason: ${reason}`,
          ipAddress: ipAddress || "127.0.0.1",
        });
      }

      return { historyRecord };
    });

    return result?.historyRecord;
  }

  /**
   * Public leaderboard: the 4 colours with points rolled up across all faculties,
   * sorted high→low. `id` is the colour ("red"), which the roster pages link to.
   */
  static async getLeaderboard() {
    const rows = await db
      .select({ colorGroup: houses.colorGroup, points: sql<number>`sum(${houses.points})::int` })
      .from(houses)
      .where(inArray(houses.id, HOUSE_IDS))
      .groupBy(houses.colorGroup);

    const points = new Map(rows.map((r) => [r.colorGroup, r.points]));
    return COLORS.map((c) => ({ ...c, points: points.get(c.id) ?? 0 })).sort((a, b) => b.points - a.points);
  }

  /**
   * Fetch recent score history logs
   */
  static async getRecentActivity(limit = 50) {
    return await db.query.scoreHistory.findMany({
      orderBy: (scoreHistory, { desc }) => [desc(scoreHistory.timestamp)],
      limit,
      with: {
        house: true,
        event: true,
      },
    });
  }
}
