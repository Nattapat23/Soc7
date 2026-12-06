import { auth } from "@/auth";
import { resolveFormArchiveAccess } from "@/lib/form-archive-access";
import { matchesFacultyScope } from "@/lib/faculty-scope";
import { downloadFormFile } from "@/lib/form-file-storage";
import { loadFormRecord } from "@/modules/forms/form-archive.service";
import { AuditService, getClientIp } from "@/modules/audit/audit.service";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A stored key is always "<uuid>.<ext>" (see form-file-storage.ts).
const KEY_PATTERN = /^[0-9a-f-]{36}\.[a-z0-9]+$/i;

// GET /api/admin/form-archive/file?id=<archiveId>&s=<submissionId>&q=<questionId>
// Streams a file answer from an ARCHIVED submission (its live submission row is
// gone, so /api/forms/file/[submissionId] can no longer resolve it).
// super_admin/admin only, faculty-scoped, every view audited (PDPA).
export async function GET(req: Request) {
  try {
    const session = await auth();
    const access = resolveFormArchiveAccess(session);
    if (!access) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const url = new URL(req.url);
    const id = url.searchParams.get("id") ?? "";
    const submissionId = url.searchParams.get("s") ?? "";
    const questionId = url.searchParams.get("q");
    if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(submissionId) || !questionId) {
      return NextResponse.json({ error: "Invalid parameters" }, { status: 400 });
    }

    const record = await loadFormRecord("archived", id);
    if (!record || !matchesFacultyScope(record.eventFaculty, access.scope)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const sub = record.submissions.find((s) => s.submissionId === submissionId);
    const key = sub?.answers?.[questionId];
    if (!sub || typeof key !== "string" || !KEY_PATTERN.test(key)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const { buffer, contentType } = await downloadFormFile(key);

    try {
      await AuditService.logAction({
        actorId: access.userId,
        action: `Viewed archived form file (archive ${id}, submission ${submissionId}, question ${questionId}, student ${sub.studentId ?? sub.userId})`,
        ipAddress: getClientIp(req),
      });
    } catch (e) {
      console.error("Failed to audit archived form-file view:", e);
    }

    const ext = key.slice(key.lastIndexOf("."));
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `inline; filename="${submissionId}-${questionId}${ext}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Archived form file view error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
