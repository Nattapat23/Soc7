import { beforeAll, describe, expect, it, vi } from "vitest";

// Onboarding → house → leaderboard/roster for the 7 faculty houses, on in-memory PGlite.
let mockSession: unknown = null;
vi.mock("@/auth", () => ({ auth: async () => mockSession }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";
import { HOUSES } from "@/lib/faculties";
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
    ...HOUSES.map((h) => ({ id: h.id, name: h.name, color: h.color, faculty: h.faculty, colorGroup: h.id })),
    { id: "masscom-red", name: "MASSFENRIR", points: 999, faculty: "MASSCOM", colorGroup: "red" },
  ]);
}, 60_000);

describe("7 faculty houses", () => {
  it.each([
    ["690110001", "HUMAN", "human"],
    ["690410001", "SOC", "soc"],
    ["691510001", "ACCBA", "accba"],
    ["691610001", "ECON", "econ"],
    ["691810001", "MASSCOM", "masscom"],
    ["691910001", "POLSCI", "polsci"],
    ["692010001", "LAW", "law"],
  ])("onboards %s into %s, ignoring a client-sent faculty", async (studentId, faculty, houseId) => {
    await db.insert(users).values({ id: studentId, name: "Test", email: `${studentId}@test.local` });
    login(studentId);
    expect((await submit(studentId, { faculty: "CAMT" })).status).toBe(200);
    const row = await db.query.users.findFirst({ where: eq(users.id, studentId) });
    expect(row).toMatchObject({ faculty, houseId, profileCompleted: true });
  });

  it("rejects a student id from a non-participating faculty", async () => {
    await db.insert(users).values({ id: "camt", name: "Test", email: "camt@test.local" });
    login("camt");
    expect((await submit("692110001")).status).toBe(400);
  });

  it("ranks exactly the 7 houses and ignores retired rows", async () => {
    await db.update(houses).set({ points: 5 }).where(eq(houses.id, "law"));
    const board = await HousesService.getLeaderboard();
    expect(board).toHaveLength(7);
    expect(board[0]).toMatchObject({ id: "law", name: "LAW PURPLE", points: 5 });
  });

  it("shows a roster only to that house's own students", async () => {
    login("691810001");
    const own = await members("masscom");
    expect(own.status).toBe(200);
    expect((await own.json()).members.map((m: { id: string }) => m.id)).toEqual(["691810001"]);
    expect((await members("law")).status).toBe(403);
    expect((await members("masscom-red")).status).toBe(404);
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
    "gives an unassigned %s a house but no data scope",
    async (role, n) => {
      await db.insert(users).values({ id: role, name: role, email: `${role}@test.local`, role, roles: ["student", role] });
      mockSession = { user: { id: role, role, roles: ["student", role] } };
      expect((await submit(`6920100${n}`)).status).toBe(200);
      const row = await db.query.users.findFirst({ where: eq(users.id, role) });
      expect(row).toMatchObject({ faculty: null, houseId: "law" });
    },
  );

  it("treats only a null faculty as CAMT when scoping", () => {
    const camt = { global: false, faculty: "CAMT" } as const;
    expect(matchesFacultyScope(null, camt)).toBe(true);
    expect(matchesFacultyScope("ARCH", camt)).toBe(false);
  });
});
