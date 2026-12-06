import { auth } from "@/auth";
import { db } from "@/db";
import { events, formArchives, formSubmissions, forms } from "@/db/schema";
import { resolveFormArchiveAccess } from "@/lib/form-archive-access";
import { matchesFacultyScope } from "@/lib/faculty-scope";
import { count, desc, eq, lt } from "drizzle-orm";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export type FormArchiveItem = {
  kind: "live" | "archived";
  id: string; // forms.id for live, form_archives.id for archived
  title: string;
  formType: string;
  eventId: string;
  eventTitle: string;
  eventEndTime: string | null;
  submissionCount: number;
  archivedAt: string | null;
  reason: string | null; // 'event_deleted' | 'form_deleted' for archived
};

// GET /api/admin/form-archive — every form whose event has ENDED (still live in
// the DB) plus every archived snapshot (event or form was deleted). Metadata
// only; submissions are fetched per form via ./export. super_admin/admin only,
// faculty-scoped for admin.
export async function GET() {
  try {
    const session = await auth();
    const access = resolveFormArchiveAccess(session);
    if (!access) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const submissionCounts = db
      .select({ formId: formSubmissions.formId, n: count().as("n") })
      .from(formSubmissions)
      .groupBy(formSubmissions.formId)
      .as("submission_counts");

    const liveRows = await db
      .select({
        id: forms.id,
        title: forms.title,
        formType: forms.formType,
        eventId: events.id,
        eventTitle: events.title,
        eventFaculty: events.faculty,
        eventEndTime: events.endTime,
        submissionCount: submissionCounts.n,
      })
      .from(forms)
      .innerJoin(events, eq(forms.eventId, events.id))
      .leftJoin(submissionCounts, eq(submissionCounts.formId, forms.id))
      .where(lt(events.endTime, new Date()))
      .orderBy(desc(events.endTime));

    const archivedRows = await db
      .select({
        id: formArchives.id,
        title: formArchives.title,
        formType: formArchives.formType,
        eventId: formArchives.eventId,
        eventTitle: formArchives.eventTitle,
        eventFaculty: formArchives.eventFaculty,
        eventEndTime: formArchives.eventEndTime,
        submissionCount: formArchives.submissionCount,
        archivedAt: formArchives.archivedAt,
        reason: formArchives.reason,
      })
      .from(formArchives)
      .orderBy(desc(formArchives.archivedAt));

    const items: FormArchiveItem[] = [
      ...liveRows
        .filter((r) => matchesFacultyScope(r.eventFaculty, access.scope))
        .map((r) => ({
          kind: "live" as const,
          id: r.id,
          title: r.title,
          formType: r.formType,
          eventId: r.eventId,
          eventTitle: r.eventTitle,
          eventEndTime: r.eventEndTime ? r.eventEndTime.toISOString() : null,
          submissionCount: Number(r.submissionCount ?? 0),
          archivedAt: null,
          reason: null,
        })),
      ...archivedRows
        .filter((r) => matchesFacultyScope(r.eventFaculty, access.scope))
        .map((r) => ({
          kind: "archived" as const,
          id: r.id,
          title: r.title,
          formType: r.formType,
          eventId: r.eventId,
          eventTitle: r.eventTitle,
          eventEndTime: r.eventEndTime ? r.eventEndTime.toISOString() : null,
          submissionCount: r.submissionCount,
          archivedAt: r.archivedAt.toISOString(),
          reason: r.reason,
        })),
    ];

    return NextResponse.json({ items });
  } catch (error) {
    console.error("Failed to list form archive:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
