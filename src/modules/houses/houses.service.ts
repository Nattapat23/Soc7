import { db } from "@/db";
import { houses, scoreHistory } from "@/db/schema";
import { eq, inArray, sql } from "drizzle-orm";
import { AuditService } from "../audit/audit.service";
import { HOUSES, HOUSE_IDS } from "@/lib/faculties";

export class HousesService {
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
   * Public leaderboard: the 7 faculty houses, sorted high→low. Names and colours
   * come from src/lib/faculties.ts; retired faculty×colour rows are ignored.
   */
  static async getLeaderboard() {
    const rows = await db
      .select({ id: houses.id, points: houses.points })
      .from(houses)
      .where(inArray(houses.id, HOUSE_IDS));

    const pointsById = new Map(rows.map((r) => [r.id, r.points]));
    return HOUSES.map((h) => ({
      id: h.id,
      name: h.name,
      color: h.color,
      points: pointsById.get(h.id) ?? 0,
    })).sort((a, b) => b.points - a.points);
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
