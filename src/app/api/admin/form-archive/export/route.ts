import { auth } from "@/auth";
import { resolveFormArchiveAccess } from "@/lib/form-archive-access";
import { matchesFacultyScope } from "@/lib/faculty-scope";
import { allQuestions, computeScore, normalizeForm, type AnswerMap } from "@/lib/form-schema";
import { loadFormRecord } from "@/modules/forms/form-archive.service";
import { AuditService, getClientIp } from "@/modules/audit/audit.service";
import { NextResponse } from "next/server";

// xlsx is a CommonJS package — keep this route on the Node.js runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/admin/form-archive/export?kind=live|archived&id=<uuid>
// One form's submissions as .xlsx: one row per respondent, one column per
// question (plus score when the form is graded). Works for live forms and for
// archived snapshots of deleted events/forms. super_admin/admin only.
export async function GET(req: Request) {
  try {
    const session = await auth();
    const access = resolveFormArchiveAccess(session);
    if (!access) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const url = new URL(req.url);
    const kind = url.searchParams.get("kind");
    const id = url.searchParams.get("id") ?? "";
    if ((kind !== "live" && kind !== "archived") || !UUID_PATTERN.test(id)) {
      return NextResponse.json({ error: "Invalid kind or id" }, { status: 400 });
    }

    const record = await loadFormRecord(kind, id);
    // Out-of-scope is reported as not-found so a foreign id doesn't confirm existence.
    if (!record || !matchesFacultyScope(record.eventFaculty, access.scope)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const normalized = normalizeForm(record.questions);
    const questions = allQuestions(normalized);
    const anyGraded = questions.some((q) => q.graded && q.correct != null);
    const qcols = questions.map((q, i) => ({ key: `Q${i + 1}: ${q.label || "Untitled"}`, q }));
    const header = [
      "Name", "Nickname", "Student ID", "Email", "Major", "Phone", "Contact Channels", "House",
      "Submitted (Bangkok)",
      ...(anyGraded ? ["Score", "Max Score"] : []),
      ...qcols.map((c) => c.key),
    ];

    const origin = url.origin;
    const fileUrl = (submissionId: string, questionId: string) =>
      record.kind === "live"
        ? `${origin}/api/forms/file/${submissionId}?q=${encodeURIComponent(questionId)}`
        : `${origin}/api/admin/form-archive/file?id=${record.id}&s=${submissionId}&q=${encodeURIComponent(questionId)}`;
    const fmt = (v: unknown) =>
      v == null ? "" : Array.isArray(v) ? v.join(", ") : String(v);

    const rows = record.submissions.map((s) => {
      const row: Record<string, string | number> = {
        "Name": s.studentName ?? "",
        "Nickname": s.nickname ?? "",
        "Student ID": s.studentId ?? "",
        "Email": s.email ?? "",
        "Major": s.major ?? "",
        "Phone": s.phone ?? "",
        "Contact Channels": s.contactChannels ?? "",
        "House": s.houseId ?? "",
        "Submitted (Bangkok)": s.submittedAt
          ? new Date(s.submittedAt).toLocaleString("en-GB", { timeZone: "Asia/Bangkok" })
          : "",
      };
      if (anyGraded) {
        const { score, maxScore } = computeScore(normalized, (s.answers as AnswerMap) || {});
        row["Score"] = score;
        row["Max Score"] = maxScore;
      }
      for (const c of qcols) {
        const ans = s.answers?.[c.q.id];
        row[c.key] = c.q.type === "file"
          ? (typeof ans === "string" && ans ? fileUrl(s.submissionId, c.q.id) : "")
          : fmt(ans);
      }
      return row;
    });

    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(rows, { header });
    ws["!autofilter"] = { ref: ws["!ref"] || "A1" };
    ws["!cols"] = header.map((h) => ({ wch: Math.min(45, Math.max(12, h.length + 2)) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Submissions");
    const buf: Buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    await AuditService.logAction({
      actorId: access.userId,
      action: `Exported ${record.kind} form "${record.title}" (${record.id}) of event "${record.eventTitle}" — ${record.submissions.length} submissions with respondent identity`,
      ipAddress: getClientIp(req),
    });

    const sanitize = (s: string) =>
      s.replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, "_").replace(/^_+|_+$/g, "");
    const name = sanitize(`${record.eventTitle}_${record.title}`).slice(0, 70) || "form";
    const fileName = `submissions_${name}.xlsx`;
    const asciiName = fileName.replace(/[^\x20-\x7E]/g, "_");

    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Failed to export form archive XLSX:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
