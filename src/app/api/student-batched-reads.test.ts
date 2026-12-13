import { describe, it, expect, beforeAll, vi } from "vitest";

// Covers the student-facing routes whose DB reads were batched into fewer round
// trips (form list, pending-forms banner, history, registration quotas, scanner
// pre-test warning). Runs against the in-memory PGlite instance src/db/index.ts
// creates under vitest (see vitest.config.ts). Never a real DB.

let mockSession: unknown = null;
vi.mock("@/auth", () => ({ auth: async () => mockSession }));

import { db } from "@/db";
import * as schema from "@/db/schema";
import { GET as getEventForms } from "@/app/api/events/[id]/form/route";
import { GET as getPendingForms } from "@/app/api/forms/pending/route";
import { GET as getHistory } from "@/app/api/profile/history/route";
import { POST as register } from "@/app/api/events/[id]/register/route";
import { ScannerService } from "@/modules/events/scanner.service";

const { users, events, eventSessions, forms, formSubmissions, attendance } = schema;

const ME = "student-me";
const OTHER = "student-other";
const THAI_2 = "student-thai-2";
const INTL = "student-intl";
const questions = { version: 2, sections: [{ id: "s1", questions: [] }] };

function sessionFor(id: string, studentId: string) {
  return { user: { id, role: "student", roles: ["student"], studentId } };
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function seedEvent(title: string, extra: Partial<typeof events.$inferInsert> = {}) {
  const [ev] = await db.insert(events).values({
    title,
    faculty: "CAMT",
    startTime: new Date(Date.now() - 3600_000),
    endTime: new Date(Date.now() + 3600_000),
    ...extra,
  }).returning();
  const [session] = await db.insert(eventSessions).values({
    eventId: ev.id,
    startTime: ev.startTime,
    endTime: ev.endTime,
  }).returning();
  return { ev, session };
}

// Attended event with a pre-test (submitted by ME) and a post-test (not submitted).
let attended: Awaited<ReturnType<typeof seedEvent>>;
let preForm: typeof forms.$inferSelect;
let postForm: typeof forms.$inferSelect;
// Registered-only event: its K_pre is owed, its K_post is not (needs a check-in).
let registered: Awaited<ReturnType<typeof seedEvent>>;
let regPre: typeof forms.$inferSelect;
// An event ME has nothing to do with.
let unrelatedForm: typeof forms.$inferSelect;

beforeAll(async () => {
  const { pushSchema } = await import("drizzle-kit/api");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drizzle-kit's api typing wants its own db type
  const { apply } = await pushSchema(schema, db as any);
  await apply();

  const base = { profileCompleted: true, faculty: "CAMT" as const, role: "student" };
  await db.insert(users).values([
    { ...base, id: ME, name: "Me", email: "me@cmu.ac.th", studentId: "650000001" },
    { ...base, id: OTHER, name: "Other", email: "other@cmu.ac.th", studentId: "650000002" },
    { ...base, id: THAI_2, name: "Thai 2", email: "t2@cmu.ac.th", studentId: "650000003" },
    { ...base, id: INTL, name: "Intl", email: "intl@cmu.ac.th", studentId: "650000501" },
  ]);

  attended = await seedEvent("Attended event");
  [preForm, postForm] = await db.insert(forms).values([
    { eventId: attended.ev.id, formType: "K_pre", title: "Pre", questions, sortOrder: 0 },
    { eventId: attended.ev.id, formType: "K_post", title: "Post", questions, sortOrder: 1 },
  ]).returning();
  await db.insert(attendance).values({
    eventId: attended.ev.id, sessionId: attended.session.id, studentId: ME,
    status: "attended", checkInTime: new Date(),
  });
  await db.insert(formSubmissions).values([
    { formId: preForm.id, studentId: ME, answers: {} },
    // Someone else's post-test submission must not count as mine.
    { formId: postForm.id, studentId: OTHER, answers: {} },
  ]);

  registered = await seedEvent("Registered event");
  [regPre] = await db.insert(forms).values([
    { eventId: registered.ev.id, formType: "K_pre", title: "Reg pre", questions, sortOrder: 0 },
    { eventId: registered.ev.id, formType: "K_post", title: "Reg post", questions, sortOrder: 1 },
  ]).returning();
  await db.insert(attendance).values({
    eventId: registered.ev.id, sessionId: registered.session.id, studentId: ME, status: "registered",
  });

  const unrelated = await seedEvent("Unrelated event");
  [unrelatedForm] = await db.insert(forms).values({
    eventId: unrelated.ev.id, formType: "K_pre", title: "Unrelated pre", questions,
  }).returning();
});

describe("GET /api/events/[id]/form", () => {
  it("returns this event's forms with only MY submission state", async () => {
    mockSession = sessionFor(ME, "650000001");
    const res = await getEventForms(new Request("http://x"), params(attended.ev.id));
    const body = await res.json();
    expect(body.hasAttended).toBe(true);
    const byId = Object.fromEntries(body.forms.map((f: { id: string }) => [f.id, f]));
    expect(Object.keys(byId).sort()).toEqual([preForm.id, postForm.id].sort());
    expect(byId[preForm.id].hasSubmitted).toBe(true);
    expect(byId[postForm.id].hasSubmitted).toBe(false);
  });

  it("reports hasAttended=false for a registered-only event", async () => {
    mockSession = sessionFor(ME, "650000001");
    const res = await getEventForms(new Request("http://x"), params(registered.ev.id));
    expect((await res.json()).hasAttended).toBe(false);
  });
});

describe("GET /api/forms/pending", () => {
  it("lists only forms I still owe and can submit, with the event title", async () => {
    mockSession = sessionFor(ME, "650000001");
    const body = await (await getPendingForms()).json();
    const ids = body.forms.map((f: { formId: string }) => f.formId).sort();
    // Owed: the attended event's post-test and the registered event's pre-test.
    // Not owed: my submitted pre-test, the registered event's post-test (no
    // check-in), and the unrelated event's form.
    expect(ids).toEqual([postForm.id, regPre.id].sort());
    expect(ids).not.toContain(unrelatedForm.id);
    const reg = body.forms.find((f: { formId: string }) => f.formId === regPre.id);
    expect(reg.eventTitle).toBe("Registered event");
  });

  it("returns nothing for a student with no events", async () => {
    mockSession = sessionFor(INTL, "650000501");
    expect((await (await getPendingForms()).json()).forms).toEqual([]);
  });
});

describe("GET /api/profile/history", () => {
  it("shows my events with per-form submitted status", async () => {
    mockSession = sessionFor(ME, "650000001");
    const res = await getHistory();
    expect(res.status).toBe(200);
    const body = await res.json();
    const entries = Array.isArray(body) ? body : body.history ?? body.entries ?? body;
    const json = JSON.stringify(entries);
    expect(json).toContain("Attended event");
    expect(json).toContain("Registered event");
    expect(json).not.toContain("Unrelated event");
    const allForms = (entries as { forms?: { id: string; formStatus: string }[] }[])
      .flatMap((e) => e.forms ?? []);
    expect(allForms.find((f) => f.id === preForm.id)?.formStatus).toBe("submitted");
    expect(allForms.find((f) => f.id === postForm.id)?.formStatus).not.toBe("submitted");
  });
});

describe("POST /api/events/[id]/register quotas", () => {
  it("enforces the Thai cohort quota and lets an international student in", async () => {
    const { ev, session } = await seedEvent("Thai quota event", { quotaThai: 1, quota: 10 });
    await db.insert(attendance).values({ eventId: ev.id, sessionId: session.id, studentId: OTHER });

    mockSession = sessionFor(THAI_2, "650000003");
    const full = await register(new Request("http://x", { method: "POST" }), params(ev.id));
    expect(full.status).toBe(422);
    expect((await full.json()).error).toBe("Thai student quota is full");

    mockSession = sessionFor(INTL, "650000501");
    const ok = await register(new Request("http://x", { method: "POST" }), params(ev.id));
    expect(ok.status).toBe(201);
  });

  it("enforces the overall quota", async () => {
    const { ev, session } = await seedEvent("Full event", { quota: 1 });
    await db.insert(attendance).values({ eventId: ev.id, sessionId: session.id, studentId: OTHER });
    mockSession = sessionFor(THAI_2, "650000003");
    const res = await register(new Request("http://x", { method: "POST" }), params(ev.id));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("Event is full");
  });

  it("registers, returns the pre-test, and refuses a second registration", async () => {
    const { ev } = await seedEvent("Open event");
    const [pre] = await db.insert(forms).values({
      eventId: ev.id, formType: "K_pre", title: "Open pre", questions,
    }).returning();
    mockSession = sessionFor(THAI_2, "650000003");
    const res = await register(new Request("http://x", { method: "POST" }), params(ev.id));
    expect(res.status).toBe(201);
    expect((await res.json()).preTest).toEqual({ formId: pre.id, title: "Open pre", status: "open" });

    const again = await register(new Request("http://x", { method: "POST" }), params(ev.id));
    expect(again.status).toBe(409);
  });
});

describe("ScannerService.getPreTestWarning", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- private helper under test
  const warn = (eventId: string, userId: string) => (ScannerService as any).getPreTestWarning(eventId, userId);

  it("warns only when the student has not submitted the pre-test", async () => {
    expect(await warn(attended.ev.id, ME)).toBeNull(); // submitted
    expect(await warn(attended.ev.id, OTHER)).toEqual({ formId: preForm.id, title: "Pre" });
  });

  it("returns null when the event has no pre-test", async () => {
    const { ev } = await seedEvent("No pre-test");
    expect(await warn(ev.id, ME)).toBeNull();
  });
});
