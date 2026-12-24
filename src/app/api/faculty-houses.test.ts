import { beforeAll, describe, expect, it, vi } from "vitest";

// Onboarding, house draw, leaderboard and roster for 7 faculties × 4 colours, on in-memory PGlite.
let mockSession: unknown = null;
vi.mock("@/auth", () => ({ auth: async () => mockSession }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq, inArray, like } from "drizzle-orm";
import { COLORS, HOUSES } from "@/lib/faculties";
import { matchesFacultyScope } from "@/lib/faculty-scope";
import { POST as onboard } from "@/app/api/profile/route";
import { GET as getMembers } from "@/app/api/houses/[houseId]/members/route";
import { HousesService } from "@/modules/houses/houses.service";

const { users, houses } = schema;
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
    await Promise.all(ids.map(({ id, faculty }) => HousesService.assignRandomHouse(id, faculty)));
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
      await HousesService.assignRandomHouse(id, faculty);
      await HousesService.assignRandomHouse(id, faculty);
      drawn.push((await db.query.users.findFirst({ where: eq(users.id, id) }))?.houseId);
    }
    random.mockRestore();
    expect(drawn).toEqual(["soc-red", "human-blue"]);
    await HousesService.assignRandomHouse("camt", "CAMT");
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
});
