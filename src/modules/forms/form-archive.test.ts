import { describe, it, expect, beforeAll, vi } from "vitest";

// Runs against the in-memory PGlite instance src/db/index.ts creates under
// vitest (DB_TYPE=pglite + NODE_ENV=test — see vitest.config.ts). Never a real DB.

let mockSession: unknown = null;
vi.mock("@/auth", () => ({ auth: async () => mockSession }));

import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";
import { archiveForms, eraseUserFromFormArchives, loadFormRecord } from "@/modules/forms/form-archive.service";

const { users, events, forms, formSubmissions, formArchives } = schema;

const ADMIN_ID = "admin-1";
const STUDENT_ID = "student-1";
const FILE_KEY = "0b6f3a44-7d1e-4f63-9a52-2f7a0c1d9e10.pdf";

const questions = {
  version: 2,
  sections: [{
    id: "s1",
    questions: [
      { id: "q1", type: "text", label: "What did you learn?" },
      { id: "q2", type: "choice", label: "Pick one", options: ["A", "B"], graded: true, correct: "A" },
      { id: "q3", type: "file", label: "Upload proof" },
    ],
  }],
};

async function seedEventWithForm(title: string, endOffsetMs: number) {
  const [ev] = await db.insert(events).values({
    title,
    faculty: "CAMT",
    startTime: new Date(Date.now() + endOffsetMs - 3600_000),
    endTime: new Date(Date.now() + endOffsetMs),
  }).returning();
  const [form] = await db.insert(forms).values({
    eventId: ev.id,
    title: `${title} feedback`,
    questions,
  }).returning();
  const [sub] = await db.insert(formSubmissions).values({
    formId: form.id,
    studentId: STUDENT_ID,
    answers: { q1: "a lot", q2: "A", q3: FILE_KEY },
  }).returning();
  return { ev, form, sub };
}

beforeAll(async () => {
  const { pushSchema } = await import("drizzle-kit/api");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drizzle-kit's api typing wants its own db type
  const { apply } = await pushSchema(schema, db as any);
  await apply();
  await db.insert(users).values([
    { id: ADMIN_ID, name: "Admin", email: "admin@cmu.ac.th", role: "super_admin" },
    { id: STUDENT_ID, name: "Somchai", email: "somchai@cmu.ac.th", studentId: "650000001", phone: "0812345678" },
  ]);
}, 60_000);

describe("archiveForms", () => {
  it("snapshots forms + submissions so they survive the event delete", async () => {
    const { ev, form, sub } = await seedEventWithForm("Deleted Event", -86_400_000);

    await db.transaction(async (tx) => {
      const n = await archiveForms(tx, { eventId: ev.id, reason: "event_deleted", actorId: ADMIN_ID });
      expect(n).toBe(1);
      await tx.delete(events).where(eq(events.id, ev.id));
    });

    // Live rows are gone (cascade) ...
    expect(await db.query.forms.findFirst({ where: eq(forms.id, form.id) })).toBeUndefined();
    // ... but the archive holds the full snapshot with identity copied in.
    const [arc] = await db.select().from(formArchives).where(eq(formArchives.originalFormId, form.id));
    expect(arc.eventTitle).toBe("Deleted Event");
    expect(arc.reason).toBe("event_deleted");
    expect(arc.submissionCount).toBe(1);
    expect(arc.submissions[0]).toMatchObject({
      submissionId: sub.id,
      studentName: "Somchai",
      studentId: "650000001",
      email: "somchai@cmu.ac.th",
      answers: { q1: "a lot", q2: "A", q3: FILE_KEY },
    });

    const rec = await loadFormRecord("archived", arc.id);
    expect(rec?.submissions).toHaveLength(1);
  });

  it("archives only the requested form when formIds is given", async () => {
    const { ev, form } = await seedEventWithForm("Two Forms", -86_400_000);
    const [other] = await db.insert(forms).values({ eventId: ev.id, title: "other", questions }).returning();

    await db.transaction((tx) =>
      archiveForms(tx, { eventId: ev.id, formIds: [form.id], reason: "form_deleted", actorId: ADMIN_ID })
    );
    const rows = await db.select().from(formArchives).where(eq(formArchives.eventId, ev.id));
    expect(rows.map((r) => r.originalFormId)).toEqual([form.id]);
    expect(rows[0].reason).toBe("form_deleted");
    expect(other.id).not.toBe(form.id);
  });

  it("rolls the archive back if the surrounding delete fails", async () => {
    const { ev, form } = await seedEventWithForm("Rollback", -86_400_000);
    await expect(db.transaction(async (tx) => {
      await archiveForms(tx, { eventId: ev.id, reason: "event_deleted", actorId: ADMIN_ID });
      throw new Error("boom");
    })).rejects.toThrow("boom");
    const rows = await db.select().from(formArchives).where(eq(formArchives.originalFormId, form.id));
    expect(rows).toHaveLength(0);
  });
});

describe("DELETE /api/admin/events/[id]", () => {
  it("archives the event's forms before deleting it", async () => {
    mockSession = { user: { id: ADMIN_ID, role: "super_admin", roles: ["super_admin"], faculty: null } };
    const { ev, form } = await seedEventWithForm("Deleted Via Route", -86_400_000);
    const { DELETE } = await import("@/app/api/admin/events/[id]/route");
    const res = await DELETE(new Request(`http://localhost/api/admin/events/${ev.id}`, { method: "DELETE" }), {
      params: Promise.resolve({ id: ev.id }),
    });
    expect(res.status).toBe(200);
    expect(await db.query.events.findFirst({ where: eq(events.id, ev.id) })).toBeUndefined();
    const rows = await db.select().from(formArchives).where(eq(formArchives.originalFormId, form.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].submissionCount).toBe(1);
  });
});

describe("form archive API", () => {
  it("rejects non-admins", async () => {
    mockSession = { user: { id: STUDENT_ID, role: "student", roles: ["student"], faculty: "CAMT" } };
    const { GET } = await import("@/app/api/admin/form-archive/route");
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it("lists ended live forms and archived snapshots, not upcoming events", async () => {
    await seedEventWithForm("Ended Live", -3_600_000);
    await seedEventWithForm("Upcoming", 7 * 86_400_000);
    mockSession = { user: { id: ADMIN_ID, role: "super_admin", roles: ["super_admin"], faculty: null } };
    const { GET } = await import("@/app/api/admin/form-archive/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const { items } = await res.json() as { items: { kind: string; eventTitle: string; submissionCount: number }[] };
    const titles = items.map((i) => `${i.kind}:${i.eventTitle}`);
    expect(titles).toContain("live:Ended Live");
    expect(titles).toContain("archived:Deleted Event");
    expect(titles.some((t) => t.includes("Upcoming"))).toBe(false);
    expect(items.find((i) => i.eventTitle === "Ended Live")?.submissionCount).toBe(1);
  });

  it("exports an archived form to xlsx with answers, score and a file link", async () => {
    mockSession = { user: { id: ADMIN_ID, role: "super_admin", roles: ["super_admin"], faculty: null } };
    const [arc] = await db.select().from(formArchives).where(eq(formArchives.eventTitle, "Deleted Event"));
    const { GET } = await import("@/app/api/admin/form-archive/export/route");
    const res = await GET(new Request(`http://localhost/api/admin/form-archive/export?kind=archived&id=${arc.id}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("spreadsheetml");

    const XLSX = await import("xlsx");
    const wb = XLSX.read(Buffer.from(await res.arrayBuffer()), { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets["Submissions"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]["Name"]).toBe("Somchai");
    expect(rows[0]["Student ID"]).toBe("650000001");
    expect(rows[0]["Q1: What did you learn?"]).toBe("a lot");
    expect(rows[0]["Score"]).toBe(1);
    expect(String(rows[0]["Q3: Upload proof"])).toContain(`/api/admin/form-archive/file?id=${arc.id}`);
  });

  it("hides another faculty's archive from a faculty-scoped admin", async () => {
    mockSession = { user: { id: ADMIN_ID, role: "admin", roles: ["admin"], faculty: "ARTS" } };
    const [arc] = await db.select().from(formArchives).where(eq(formArchives.eventTitle, "Deleted Event"));
    const { GET } = await import("@/app/api/admin/form-archive/export/route");
    const res = await GET(new Request(`http://localhost/api/admin/form-archive/export?kind=archived&id=${arc.id}`));
    expect(res.status).toBe(404);
  });
});

describe("eraseUserFromFormArchives (PDPA)", () => {
  it("removes only that user's archived submissions and fixes the count", async () => {
    await db.insert(users).values({ id: "student-2", name: "Other", email: "other@cmu.ac.th" });
    const { ev, form } = await seedEventWithForm("Erasure", -86_400_000);
    await db.insert(formSubmissions).values({ formId: form.id, studentId: "student-2", answers: { q1: "keep me" } });
    await db.transaction((tx) => archiveForms(tx, { eventId: ev.id, reason: "event_deleted", actorId: ADMIN_ID }));

    const touched = await db.transaction((tx) => eraseUserFromFormArchives(tx, STUDENT_ID));
    expect(touched).toBeGreaterThan(0);

    const all = await db.select().from(formArchives);
    for (const arc of all) {
      expect(arc.submissions.some((s) => s.userId === STUDENT_ID)).toBe(false);
      expect(arc.submissionCount).toBe(arc.submissions.length);
    }
    const [arc] = await db.select().from(formArchives).where(eq(formArchives.originalFormId, form.id));
    expect(arc.submissions.map((s) => s.userId)).toEqual(["student-2"]);
  });
});
