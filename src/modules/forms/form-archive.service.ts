import { db } from "@/db";
import { events, formArchives, forms, type ArchivedFormSubmission } from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";

type DBTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type FormArchiveReason = "event_deleted" | "form_deleted";

/**
 * Copies forms and all their submissions into form_archives. Call it INSIDE the
 * same transaction as the delete that would cascade them away, so the archive
 * and the delete commit (or roll back) together — a form is never lost without
 * its snapshot.
 *
 * Identity fields are copied as they are right now: the archive must stay
 * readable after the event, the form, or even the student's account is gone.
 * Forms with zero submissions are archived too (the questions alone are still
 * a record of what was asked).
 *
 * Returns the number of forms archived.
 */
export async function archiveForms(
  tx: DBTransaction,
  params: { eventId: string; formIds?: string[]; reason: FormArchiveReason; actorId: string | null }
): Promise<number> {
  const { eventId, formIds, reason, actorId } = params;

  const event = await tx.query.events.findFirst({
    where: eq(events.id, eventId),
    columns: { id: true, title: true, faculty: true, startTime: true, endTime: true },
  });
  if (!event) return 0;

  const where = formIds && formIds.length > 0
    ? and(eq(forms.eventId, eventId), inArray(forms.id, formIds))
    : eq(forms.eventId, eventId);

  const toArchive = await tx.query.forms.findMany({
    where,
    with: {
      submissions: {
        with: {
          user: {
            columns: {
              name: true,
              studentId: true,
              email: true,
              nickname: true,
              major: true,
              phone: true,
              contactChannels: true,
              houseId: true,
            },
          },
        },
      },
    },
  });
  if (toArchive.length === 0) return 0;

  const rows = toArchive.map((f) => {
    const submissions: ArchivedFormSubmission[] = f.submissions.map((s) => ({
      submissionId: s.id,
      userId: s.studentId,
      studentName: s.user?.name ?? null,
      studentId: s.user?.studentId ?? null,
      email: s.user?.email ?? null,
      nickname: s.user?.nickname ?? null,
      major: s.user?.major ?? null,
      phone: s.user?.phone ?? null,
      contactChannels: s.user?.contactChannels ?? null,
      houseId: s.user?.houseId ?? null,
      answers: (s.answers as Record<string, unknown>) ?? {},
      submittedAt: s.submittedAt ? s.submittedAt.toISOString() : null,
    }));
    return {
      originalFormId: f.id,
      eventId: event.id,
      eventTitle: event.title,
      eventFaculty: event.faculty,
      eventStartTime: event.startTime,
      eventEndTime: event.endTime,
      formType: f.formType,
      title: f.title,
      description: f.description,
      questions: f.questions,
      submissions,
      submissionCount: submissions.length,
      reason,
      archivedBy: actorId,
    };
  });

  await tx.insert(formArchives).values(rows);
  return rows.length;
}

/** A form plus its submissions in one shape, whether it is still live or archived. */
export type FormRecordForExport = {
  kind: "live" | "archived";
  id: string;
  title: string;
  formType: string;
  eventId: string;
  eventTitle: string;
  eventFaculty: string | null;
  questions: unknown;
  submissions: ArchivedFormSubmission[];
};

/**
 * Loads a live form (forms.id) or an archived snapshot (form_archives.id) with
 * all submissions and respondent identity. Callers MUST check access (see
 * form-archive-access.ts) and the returned eventFaculty against the caller's
 * faculty scope before returning anything.
 */
export async function loadFormRecord(kind: "live" | "archived", id: string): Promise<FormRecordForExport | null> {
  if (kind === "archived") {
    const arc = await db.query.formArchives.findFirst({ where: eq(formArchives.id, id) });
    if (!arc) return null;
    return {
      kind,
      id: arc.id,
      title: arc.title,
      formType: arc.formType,
      eventId: arc.eventId,
      eventTitle: arc.eventTitle,
      eventFaculty: arc.eventFaculty,
      questions: arc.questions,
      submissions: arc.submissions ?? [],
    };
  }

  const f = await db.query.forms.findFirst({
    where: eq(forms.id, id),
    with: {
      event: { columns: { id: true, title: true, faculty: true } },
      submissions: {
        with: {
          user: {
            columns: {
              name: true, studentId: true, email: true, nickname: true,
              major: true, phone: true, contactChannels: true, houseId: true,
            },
          },
        },
        orderBy: (s, { asc }) => [asc(s.submittedAt)],
      },
    },
  });
  if (!f || !f.event) return null;
  return {
    kind,
    id: f.id,
    title: f.title,
    formType: f.formType,
    eventId: f.event.id,
    eventTitle: f.event.title,
    eventFaculty: f.event.faculty,
    questions: f.questions,
    submissions: f.submissions.map((s) => ({
      submissionId: s.id,
      userId: s.studentId,
      studentName: s.user?.name ?? null,
      studentId: s.user?.studentId ?? null,
      email: s.user?.email ?? null,
      nickname: s.user?.nickname ?? null,
      major: s.user?.major ?? null,
      phone: s.user?.phone ?? null,
      contactChannels: s.user?.contactChannels ?? null,
      houseId: s.user?.houseId ?? null,
      answers: (s.answers as Record<string, unknown>) ?? {},
      submittedAt: s.submittedAt ? s.submittedAt.toISOString() : null,
    })),
  };
}

/**
 * PDPA erasure: removes every archived submission belonging to `userId` from
 * form_archives, mirroring how their live form_submissions rows cascade away
 * when the account is deleted. Call it in the SAME transaction as the user
 * delete. Their archived file answers become unreferenced and are swept by
 * the form-file GC (form-file-gc.ts).
 *
 * Returns the number of archive rows touched.
 */
export async function eraseUserFromFormArchives(tx: DBTransaction, userId: string): Promise<number> {
  const touched = await tx.execute<{ id: string }>(sql`
    UPDATE ${formArchives}
    SET
      submissions = COALESCE(
        (SELECT jsonb_agg(e) FROM jsonb_array_elements(${formArchives.submissions}) e WHERE e->>'userId' IS DISTINCT FROM ${userId}),
        '[]'::jsonb
      ),
      submission_count = (
        SELECT count(*)::int FROM jsonb_array_elements(${formArchives.submissions}) e WHERE e->>'userId' IS DISTINCT FROM ${userId}
      )
    WHERE ${formArchives.submissions} @> jsonb_build_array(jsonb_build_object('userId', ${userId}::text))
    RETURNING id
  `);
  // postgres-js returns an array of rows; PGlite (dev/tests) returns { rows }.
  const rows = Array.isArray(touched) ? touched : (touched as { rows?: unknown[] }).rows ?? [];
  return rows.length;
}
