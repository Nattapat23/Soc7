import { db } from "@/db";
import { houses, scoreHistory, users } from "@/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { AuditService } from "../audit/audit.service";
import { COLORS, HOUSES, HOUSE_IDS } from "@/lib/faculties";

// Transaction-scoped advisory lock serializing house draws, so two simultaneous
// first check-ins can't both read the same least-full colour. Distinct from the audit
// and award lock keys.
const HOUSE_BALANCE_LOCK_KEY = 824517;

export class HousesService {
  /**
   * Draws a house for a student who has none: a random colour within their faculty,
   * chosen among the colours with the fewest members so the 4 stay even. No-op if the
   * faculty doesn't participate or the student already has a house.
   */
  static async assignRandomHouse(userId: string, faculty: string | null | undefined): Promise<void> {
    const options = HOUSES.filter((h) => h.faculty === faculty).map((h) => h.id);
    if (options.length === 0) return;

    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${HOUSE_BALANCE_LOCK_KEY})`);
      const rows = await tx
        .select({ houseId: users.houseId, count: sql<number>`count(*)::int` })
        .from(users)
        .where(inArray(users.houseId, options))
        .groupBy(users.houseId);
      const counts = new Map(rows.map((r) => [r.houseId, r.count]));
      const fewest = Math.min(...options.map((id) => counts.get(id) ?? 0));
      const candidates = options.filter((id) => (counts.get(id) ?? 0) === fewest);
      const houseId = candidates[Math.floor(Math.random() * candidates.length)];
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
