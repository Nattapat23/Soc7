import { auth } from "@/auth";
import { db } from "@/db";
import { attendance, events, users, forms, formSubmissions } from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { getFormAvailability } from "@/lib/form-access";
import { buildViewer, isEligibleFor, isEligibleForGuest } from "@/lib/event-access";
import { ClubsService } from "@/modules/clubs/clubs.service";
import { resolveFacultyViewScope, canViewEventFaculty } from "@/lib/faculty-scope";

// Fail fast instead of hanging to the 300s platform default if the DB pooler stalls.
export const maxDuration = 20;

// Registered seat counts per event — DISTINCT students holding a seat, which is
// exactly the headcount the register route enforces quota against (a multi-day
// 'once' event creates extra attended rows per day for the same person, so
// count(*) would inflate it). This whole-table GROUP BY would otherwise re-run on
// every student dashboard poll, so cache it at the app layer for 15s (mirrors
// getAttendeeCounts in /api/admin/events). The per-user attendance/preForm reads
// below stay live — only this global aggregate is cached.
const getSeatCounts = unstable_cache(
  async () =>
    db
      .select({
        eventId: attendance.eventId,
        value: sql<number>`count(distinct ${attendance.studentId})`,
      })
      .from(attendance)
      // Staff rows don't count toward the displayed "X / quota" headcount —
      // mirrors the quota exemption in register/route.ts, scanner.service.ts,
      // and the admin list's getAttendeeCounts. Without this filter, staff
      // registering for their own event inflated the numerator past quota
      // (e.g. showing "17/16") even though the quota check itself already
      // excludes them.
      .where(eq(attendance.isStaff, false))
      .groupBy(attendance.eventId),
  ["events-seat-counts"],
  { revalidate: 15, tags: ["events-seat-counts"] },
);

// GET /api/events — List all upcoming & past events (student-facing, FE-04)
export async function GET() {
  try {
    const session = await auth();


    // Every lookup below that doesn't depend on another runs in ONE round trip
    // (the DB is a network hop away; sequential awaits added up to >1s).
    const userId = session?.user?.id;
    const [rawEvents, seatCounts, me, clubIds, userAttendances] = await Promise.all([
      db.query.events.findMany({
        orderBy: (events, { asc }) => [asc(events.startTime)],
      }),
      getSeatCounts(),
      userId
        ? db.query.users.findFirst({
            where: eq(users.id, userId),
            columns: { major: true, faculty: true },
          })
        : Promise.resolve(undefined),
      userId ? ClubsService.getMemberClubIds(userId) : Promise.resolve([] as string[]),
      userId
        ? db.query.attendance.findMany({
            where: eq(attendance.studentId, userId),
            columns: { eventId: true, checkInTime: true, status: true },
          })
        : Promise.resolve([]),
    ]);
    // Strip internal president-ownership/review-state metadata before it
    // ever reaches a student/guest response — ownerClubIds/ownerMajors
    // identify which club_president/major_president manages an event (see
    // EventScopeService), and pendingDetailsChanges/pendingDetailsSubmittedBy/
    // pendingDetailsSubmittedAt hold an unapproved president edit awaiting
    // staff review (see PUT /api/admin/events/[id]) — none of this has any
    // bearing on student eligibility or what a student should see, so this
    // student-facing feed has no reason to expose it.
    const allEvents = rawEvents.map((event) => {
      const sanitized = { ...event };
      delete (sanitized as { ownerClubIds?: unknown }).ownerClubIds;
      delete (sanitized as { ownerMajors?: unknown }).ownerMajors;
      delete (sanitized as { pendingDetailsChanges?: unknown }).pendingDetailsChanges;
      delete (sanitized as { pendingDetailsSubmittedBy?: unknown }).pendingDetailsSubmittedBy;
      delete (sanitized as { pendingDetailsSubmittedAt?: unknown }).pendingDetailsSubmittedAt;
      return sanitized;
    });

    // Registered seat counts per event (see getSeatCounts) — one cached grouped
    // query, reused by both the guest and authenticated branches so the dashboard
    // can show "X / quota".
    const seatCountMap = new Map(seatCounts.map((c) => [c.eventId, Number(c.value)]));

    if (!session?.user) {
      // For guest, filter events by allowedRoles: only show if no role limits, or if "student" is allowed
      const eligibleEvents = allEvents.filter((event) => isEligibleForGuest(event));

      const enrichedEvents = eligibleEvents.map((event) => ({
        ...event,
        isRegistered: false,
        attendanceStatus: null,
        registeredCount: seatCountMap.get(event.id) ?? 0,
      }));
      return NextResponse.json(enrichedEvents);
    }

    const userRoles = session.user.roles || [session.user.role || "student"];

    // Major/faculty used for major- and faculty-based access control (not on
    // the session token).

    // Faculty scoping (see src/lib/faculty-scope.ts): a non-super_admin
    // student/staff viewer only sees events in their own faculty — this is
    // what keeps a CAMT student from seeing MASSCOM/ARCH/ARTS events (and
    // vice versa). An account with no faculty assigned yet sees only events
    // it's already registered/checked into (see the bypass below).
    const facultyScope = resolveFacultyViewScope(userRoles, me?.faculty);

    // Club memberships (any role) — powers the allowedClubs eligibility check below.

    // Single shared visibility predicate (also used by the calendar + .ics feed).
    const viewer = buildViewer({
      roles: userRoles,
      studentId: session.user.studentId,
      major: me?.major,
      clubIds,
    });

    // Fetch the user's attendance up front: a student who has an attendance row
    // for an event must always see it on their dashboard, even if the event's
    // audience/role/major restrictions would otherwise exclude them. Admins can
    // manually check in (or walk in) a student to a restricted event via the
    // scanner — which bypasses every eligibility rule below — so the dashboard
    // has to honour that same bypass or the check-in silently vanishes here.
    const viewerId = session.user.id!;

    const attendanceMap = new Map(userAttendances.map((a) => [a.eventId, a.status]));

    const eligibleEvents = allEvents.filter((event) => {
      // Always surface an event the student is registered for / checked into,
      // regardless of the eligibility rules below (mirrors staff manually
      // walking someone into an out-of-faculty event via the scanner).
      if (attendanceMap.has(event.id)) return true;
      if (!canViewEventFaculty(event.faculty, facultyScope)) return false;
      return isEligibleFor(event, viewer);
    });

    // Pre-test (K_pre) status per event, so the dashboard can force a student to
    // complete a required pre-test right after registering. We surface the form id
    // plus a status: "open" (must complete), "submitted" (done), or
    // "upcoming"/"closed" (can't submit yet/anymore, so not forced).
    const eligibleIds = eligibleEvents.map((e) => e.id);
    const preForms = eligibleIds.length
      ? await db.query.forms.findMany({
          where: and(eq(forms.formType, "K_pre"), inArray(forms.eventId, eligibleIds)),
          orderBy: (f, { asc }) => [asc(f.sortOrder), asc(f.createdAt)],
        })
      : [];

    // First K_pre form per event (an event normally has at most one).
    const preByEvent = new Map<string, (typeof preForms)[number]>();
    for (const f of preForms) {
      if (!preByEvent.has(f.eventId)) preByEvent.set(f.eventId, f);
    }

    const preFormIds = preForms.map((f) => f.id);
    const preSubs = preFormIds.length
      ? await db.query.formSubmissions.findMany({
          where: and(
            eq(formSubmissions.studentId, viewerId),
            inArray(formSubmissions.formId, preFormIds)
          ),
          columns: { formId: true },
        })
      : [];
    const submittedFormIds = new Set(preSubs.map((s) => s.formId));

    const enrichedEvents = eligibleEvents.map((event) => {
      const pf = preByEvent.get(event.id);
      const preTest = pf
        ? {
            formId: pf.id,
            title: pf.title,
            status: submittedFormIds.has(pf.id) ? "submitted" : getFormAvailability(pf),
          }
        : null;
      return {
        ...event,
        isRegistered: attendanceMap.has(event.id),
        attendanceStatus: attendanceMap.get(event.id) || null,
        registeredCount: seatCountMap.get(event.id) ?? 0,
        preTest,
      };
    });

    return NextResponse.json(enrichedEvents);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
