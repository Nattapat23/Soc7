import { beforeAll, describe, expect, it, vi } from "vitest";

// Onboarding, house draw, leaderboard and roster for 7 faculties × 4 colours, on in-memory PGlite.
process.env.AUTH_SECRET ??= "test-only";
let mockSession: unknown = null;
vi.mock("@/auth", () => ({ auth: async () => mockSession }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq, inArray, like } from "drizzle-orm";
import { COLORS, HOUSES } from "@/lib/faculties";
import { canViewEventFaculty, matchesFacultyScope, resolveWriteFaculty } from "@/lib/faculty-scope";
import { checkAndAwardPastEventPoints } from "@/lib/award-points";
import { ScannerService } from "@/modules/events/scanner.service";
import { GET as listEvents } from "@/app/api/events/route";
import { POST as register } from "@/app/api/events/[id]/register/route";
import { POST as onboard } from "@/app/api/profile/route";
import { GET as getMembers } from "@/app/api/houses/[houseId]/members/route";
import { HousesService } from "@/modules/houses/houses.service";

const { users, houses, events, eventSessions, attendance, scoreHistory } = schema;
const NO_EVENT = "00000000-0000-4000-8000-000000000000";
const login = (id: string) => { mockSession = { user: { id, role: "student", roles: ["student"] } }; };
const submit = (studentId: string, extra = {}) =>
  onboard(new Request("http://test/api/profile", { method: "POST", body: JSON.stringify({ name: "Test", studentId, ...extra }) }));
const members = (houseId: string) =>
  getMembers(new Request("http://test"), { params: Promise.resolve({ houseId }) });

beforeAll(async () => {
  const { pushSchema } = await import("drizzle-kit/api");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drizzle-kit's api typing wants its own db type
  const { apply } = await pushSchema(schema, db as any);
  await apply();
  await db.insert(houses).values([
    ...HOUSES.map((h) => ({ id: h.id, name: h.name, color: h.color, faculty: h.faculty, colorGroup: h.colorGroup })),
    { id: "red", name: "Ashkayn", points: 999, faculty: "CAMT", colorGroup: "red" },
  ]);
}, 60_000);

describe("7 faculties × 4 colours", () => {
  it.each([
    ["690110001", "HUMAN"],
    ["690410001", "SOC"],
    ["691510001", "ACCBA"],
    ["691610001", "ECON"],
    ["691810001", "MASSCOM"],
    ["691910001", "POLSCI"],
    ["692010001", "LAW"],
  ])("onboards %s into %s, ignoring a client-sent faculty", async (studentId, faculty) => {
    await db.insert(users).values({ id: studentId, name: "Test", email: `${studentId}@test.local` });
    login(studentId);
    expect((await submit(studentId, { faculty: "CAMT" })).status).toBe(200);
    const row = await db.query.users.findFirst({ where: eq(users.id, studentId) });
    expect(row).toMatchObject({ faculty, houseId: null, profileCompleted: true });
  });

  it("rejects a student id from a non-participating faculty", async () => {
    await db.insert(users).values({ id: "camt", name: "Test", email: "camt@test.local" });
    login("camt");
    expect((await submit("692110001")).status).toBe(400);
  });

  it("draws each faculty's students evenly into the 4 colours, mixed across faculties", async () => {
    const ids = ["LAW", "ECON"].flatMap((f) => Array.from({ length: 10 }, (_, i) => ({ id: `${f}-${i}`, faculty: f })));
    await db.insert(users).values(ids.map(({ id, faculty }) => ({ id, name: id, email: `${id}@test.local`, faculty, profileCompleted: true })));
    await Promise.all(ids.map(({ id, faculty }) => HousesService.assignRandomHouse(id, faculty, NO_EVENT)));
    for (const f of ["LAW", "ECON"]) {
      const rows = await db.query.users.findMany({ where: like(users.id, `${f}-%`) });
      const perColour = COLORS.map((c) => rows.filter((r) => r.houseId === `${f.toLowerCase()}-${c.id}`).length);
      expect(perColour.sort()).toEqual([2, 2, 3, 3]);
    }
  });

  it("picks the colour at random, keeps an existing house, and skips non-participants", async () => {
    const random = vi.spyOn(Math, "random");
    const drawn = [];
    for (const [i, r] of [0, 0.99].entries()) {
      const faculty = ["SOC", "HUMAN"][i];
      const id = `rnd-${i}`;
      await db.insert(users).values({ id, name: id, email: `${id}@test.local`, faculty });
      random.mockReturnValue(r);
      await HousesService.assignRandomHouse(id, faculty, NO_EVENT);
      await HousesService.assignRandomHouse(id, faculty, NO_EVENT);
      drawn.push((await db.query.users.findFirst({ where: eq(users.id, id) }))?.houseId);
    }
    random.mockRestore();
    expect(drawn).toEqual(["soc-red", "human-blue"]);
    await HousesService.assignRandomHouse("camt", "CAMT", NO_EVENT);
    expect((await db.query.users.findFirst({ where: eq(users.id, "camt") }))?.houseId).toBeNull();
  });

  it("rolls points up by colour across faculties and ignores retired rows", async () => {
    await db.update(houses).set({ points: 5 }).where(inArray(houses.id, ["law-blue", "econ-blue"]));
    const board = await HousesService.getLeaderboard();
    expect(board).toHaveLength(4);
    expect(board[0]).toMatchObject({ id: "blue", color: "#3b82f6", points: 10 });
    expect(board.find((b) => b.id === "red")?.points).toBe(0);
  });

  it("shows one roster per colour, spanning faculties, to that colour only", async () => {
    await db.insert(users).values(["law", "econ"].map((f) => ({
      id: `roster-${f}`, name: f, email: `roster-${f}@test.local`, faculty: f.toUpperCase(), houseId: `${f}-green`, profileCompleted: true,
    })));
    login("roster-law");
    const own = await members("green");
    expect(own.status).toBe(200);
    const ids = (await own.json()).members.map((m: { id: string }) => m.id);
    expect(ids).toEqual(expect.arrayContaining(["roster-law", "roster-econ"]));
    expect((await members("red")).status).toBe(403);
    expect((await members("law-green")).status).toBe(404);
  });

  it.each([
    ["unassigned admin sending a faculty", null, { faculty: "LAW" }, null],
    ["unassigned admin typing a student id", null, { studentId: "692010099" }, null],
    ["assigned admin typing another faculty's id", "SOC", { studentId: "692010098" }, "SOC"],
  ])("does not let staff choose their own scope: %s", async (name, assigned, body, expected) => {
    await db.insert(users).values({ id: name, name, email: `${name}@test.local`, role: "admin", roles: ["admin"], faculty: assigned });
    mockSession = { user: { id: name, role: "admin", roles: ["admin"] } };
    const res = await onboard(new Request("http://test", { method: "POST", body: JSON.stringify({ name: "Admin", ...body }) }));
    expect(res.status).toBe(200);
    expect((await db.query.users.findFirst({ where: eq(users.id, name) }))?.faculty).toBe(expected);
  });

  it.each([["smo", "11"], ["club_president", "12"], ["major_president", "13"]])(
    "gives an unassigned %s no data scope",
    async (role, n) => {
      await db.insert(users).values({ id: role, name: role, email: `${role}@test.local`, role, roles: ["student", role] });
      mockSession = { user: { id: role, role, roles: ["student", role] } };
      expect((await submit(`6920100${n}`)).status).toBe(200);
      const row = await db.query.users.findFirst({ where: eq(users.id, role) });
      expect(row).toMatchObject({ faculty: null });
    },
  );

  it("treats only a null faculty as CAMT when scoping", () => {
    const camt = { global: false, faculty: "CAMT" } as const;
    expect(matchesFacultyScope(null, camt)).toBe(true);
    expect(matchesFacultyScope("ARCH", camt)).toBe(false);
  });

  describe("joint (all-faculty) events", { timeout: 60_000 }, () => {
    const HOUR = 3_600_000;
    const makeEvent = async (faculty: string, extra: Partial<typeof events.$inferInsert> = {}) => {
      const window = { startTime: new Date(Date.now() - HOUR), endTime: new Date(Date.now() + HOUR) };
      const [event] = await db.insert(events).values({ title: `${faculty} event`, faculty, walkInsEnabled: true, ...window, ...extra }).returning();
      const [session] = await db.insert(eventSessions).values({ eventId: event.id, ...window }).returning();
      return { eventId: event.id, sessionId: session.id };
    };
    const makeStudents = async (prefix: string, faculty: string, n: number, houseId: string | null = null) => {
      const ids = Array.from({ length: n }, (_, i) => `${prefix}-${faculty}-${i}`);
      await db.insert(users).values(ids.map((id) => ({ id, name: id, email: `${id}@test.local`, faculty, houseId, profileCompleted: true })));
      return ids;
    };
    const scan = (id: string, at: { eventId: string; sessionId: string }, action: "scan" | "confirm" = "confirm") =>
      ScannerService.processScan({
        qrToken: id, ...at, action, actorId: "door", actorRole: "super_admin", viewerFacultyScope: { global: true }, ipAddress: "127.0.0.1",
      });
    const coloursOf = async (ids: string[]) => {
      const rows = await db.query.users.findMany({ where: inArray(users.id, ids) });
      return COLORS.map((c) => rows.filter((r) => r.houseId?.endsWith(`-${c.id}`)).length);
    };

    beforeAll(async () => {
      await db.insert(users).values({ id: "door", name: "door", email: "door@test.local", role: "super_admin", roles: ["super_admin"] });
    });

    it("gives a colour only at the confirmed check-in, never at registration or scan", async () => {
      const at = await makeEvent("ALL");
      const [id] = await makeStudents("reg", "POLSCI", 1);
      const house = async () => (await db.query.users.findFirst({ where: eq(users.id, id) }))?.houseId;
      login(id);
      const res = await register(new Request("http://test", { method: "POST", body: "{}" }), { params: Promise.resolve({ id: at.eventId }) });
      expect(res.status).toBe(201);
      expect(await house()).toBeNull();
      expect((await scan(id, at, "scan")).status).toBe("pending_confirmation");
      expect(await house()).toBeNull();
      expect((await scan(id, at)).status).toBe("success");
      expect(await house()).toMatch(/^polsci-/);
    });

    it("keeps the 4 colour teams within one person across uneven faculties", async () => {
      const at = await makeEvent("ALL");
      const ids = [
        ...await makeStudents("mix", "LAW", 7), ...await makeStudents("mix", "ECON", 1),
        ...await makeStudents("mix", "SOC", 3), ...await makeStudents("mix", "HUMAN", 7),
      ];
      for (const id of ids) expect((await scan(id, at)).status).toBe("success_walk_in");
      expect((await coloursOf(ids)).sort()).toEqual([4, 4, 5, 5]);
    });

    it("levels newcomers against returning students, who keep their colour", async () => {
      const at = await makeEvent("ALL");
      const returning = await makeStudents("back", "MASSCOM", 3, "masscom-red");
      const fresh = await makeStudents("new", "ACCBA", 9);
      for (const id of [...returning, ...fresh]) await scan(id, at);
      expect(await coloursOf(returning)).toEqual([3, 0, 0, 0]);
      expect(await coloursOf([...returning, ...fresh])).toEqual([3, 3, 3, 3]);
    });

    it("lists and opens registration for a joint event to any faculty, a single-faculty one only to its own", async () => {
      const joint = await makeEvent("ALL");
      const law = await makeEvent("LAW");
      const [econ] = await makeStudents("see", "ECON", 1);
      login(econ);
      const seen = (await (await listEvents()).json()).map((e: { id: string }) => e.id);
      expect(seen).toContain(joint.eventId);
      expect(seen).not.toContain(law.eventId);
      const res = await register(new Request("http://test", { method: "POST", body: "{}" }), { params: Promise.resolve({ id: law.eventId }) });
      expect(res.status).toBe(403);
    });

    it("lets only a super_admin create one; other staff may view but not manage it", () => {
      expect(resolveWriteFaculty(["super_admin"], null, "ALL")).toBe("ALL");
      expect(resolveWriteFaculty(["admin"], "LAW", "ALL")).toBe("LAW");
      const law = { global: false, faculty: "LAW" } as const;
      expect(canViewEventFaculty("ALL", law)).toBe(true);
      expect(matchesFacultyScope("ALL", law)).toBe(false);
      expect(canViewEventFaculty("ALL", { global: false, faculty: null })).toBe(false);
      expect(canViewEventFaculty("ECON", law)).toBe(false);
    });

    it("awards the winner bonus once to the colour with the most people across faculties", async () => {
      const at = await makeEvent("ALL", { pointsAwarded: 50 });
      const ids = [
        ...await makeStudents("win", "LAW", 2, "law-yellow"), ...await makeStudents("win", "ECON", 2, "econ-yellow"),
        ...await makeStudents("win", "SOC", 3, "soc-red"),
      ];
      for (const id of ids) await scan(id, at);
      await db.update(events).set({ endTime: new Date(Date.now() - 1000) }).where(eq(events.id, at.eventId));
      const points = async () => Object.fromEntries((await HousesService.getLeaderboard()).map((h) => [h.id, h.points]));
      const before = await points();
      await checkAndAwardPastEventPoints();
      expect(await points()).toEqual({ ...before, yellow: before.yellow + 50 });
      const log = await db.query.scoreHistory.findMany({ where: eq(scoreHistory.eventId, at.eventId) });
      expect(log).toHaveLength(1);
      expect(log[0].reason).toContain("WINNER: YELLOW House won with 4 attendees");
    });
  });
});
