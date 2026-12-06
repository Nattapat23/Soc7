"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Search } from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";

type FormArchiveItem = {
  kind: "live" | "archived";
  id: string;
  title: string;
  formType: string;
  eventId: string;
  eventTitle: string;
  eventEndTime: string | null;
  submissionCount: number;
  archivedAt: string | null;
  reason: string | null;
};

type Filter = "all" | "live" | "archived";

// Form archive: every form of an ENDED event (still in the DB) plus every
// snapshot taken when an event or form was deleted (form_archives). Each row
// exports its submissions to .xlsx via /api/admin/form-archive/export.
// super_admin/admin only — the API returns 403 for everyone else.
export default function AdminFormArchivePage() {
  const { t, lang } = useLanguage();
  const isTh = lang === "th";
  const [items, setItems] = useState<FormArchiveItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    const timer = setTimeout(() => {
      fetch("/api/admin/form-archive")
        .then(async (r) => {
          if (r.status === 403) throw new Error(isTh ? "เฉพาะ admin / super admin เท่านั้น" : "Admins only.");
          if (!r.ok) throw new Error(isTh ? "โหลดข้อมูลไม่สำเร็จ" : "Failed to load.");
          return r.json();
        })
        .then((d) => setItems(Array.isArray(d?.items) ? d.items : []))
        .catch((e: Error) => setError(e.message))
        .finally(() => setLoading(false));
    }, 0);
    return () => clearTimeout(timer);
  }, [isTh]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) =>
      (filter === "all" || it.kind === filter) &&
      (!q || it.title.toLowerCase().includes(q) || it.eventTitle.toLowerCase().includes(q))
    );
  }, [items, query, filter]);

  const locale = isTh ? "th-TH" : lang === "cn" ? "zh-CN" : "en-GB";
  const fmtDate = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Bangkok" })
      : "—";

  const statusBadge = (it: FormArchiveItem) => {
    if (it.kind === "live") {
      return <span className="badge badge-green">{isTh ? "กิจกรรมจบแล้ว" : "Event ended"}</span>;
    }
    return it.reason === "form_deleted"
      ? <span className="badge badge-yellow">{isTh ? "ฟอร์มถูกลบ (สำเนา)" : "Form deleted (copy)"}</span>
      : <span className="badge badge-red">{isTh ? "กิจกรรมถูกลบ (สำเนา)" : "Event deleted (copy)"}</span>;
  };

  const filters: { id: Filter; label: string }[] = [
    { id: "all", label: isTh ? "ทั้งหมด" : "All" },
    { id: "live", label: isTh ? "กิจกรรมที่จบแล้ว" : "Ended events" },
    { id: "archived", label: isTh ? "สำเนาจากการลบ" : "Deleted (archived)" },
  ];

  return (
    <div className="pb-20">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4" style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: "clamp(28px,5vw,42px)", fontWeight: 900, letterSpacing: "-0.03em", lineHeight: 1.3 }}>
          {t.formArchive}
        </h1>
      </div>

      <div className="alert alert-info" style={{ marginBottom: 24, fontSize: 13 }}>
        <span>ℹ️</span>
        <span>
          {isTh
            ? "รวมฟอร์มของกิจกรรมที่จบแล้ว และสำเนาฟอร์มที่ระบบเก็บไว้อัตโนมัติเมื่อมีการลบกิจกรรมหรือลบฟอร์ม ไฟล์ export มีข้อมูลส่วนบุคคลของผู้ตอบ และทุกการ export จะถูกบันทึกใน audit log"
            : "Forms of ended events, plus copies saved automatically whenever an event or form is deleted. Exports contain respondents' personal data and every export is recorded in the audit log."}
        </span>
      </div>

      <div className="flex flex-col sm:flex-row gap-3" style={{ marginBottom: 20 }}>
        <div style={{ position: "relative", flex: 1 }}>
          <Search size={16} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
          <input
            className="input"
            style={{ paddingLeft: 36, width: "100%" }}
            placeholder={isTh ? "ค้นหาชื่อฟอร์มหรือกิจกรรม" : "Search form or event"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex gap-2">
          {filters.map((f) => (
            <button
              key={f.id}
              className={`btn btn-sm ${filter === f.id ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "var(--radius-lg)",
          overflow: "hidden",
        }}
      >
        {loading ? (
          <div style={{ display: "flex", justifyContent: "center", padding: 60 }}>
            <div className="spinner" style={{ width: 28, height: 28 }} />
          </div>
        ) : error ? (
          <p style={{ padding: 40, textAlign: "center", color: "var(--text-muted)" }}>{error}</p>
        ) : visible.length === 0 ? (
          <p style={{ padding: 40, textAlign: "center", color: "var(--text-muted)" }}>
            {isTh ? "ไม่มีฟอร์มในคลัง" : "No forms in the archive."}
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="data-table" style={{ minWidth: 860 }}>
              <thead>
                <tr>
                  <th>{isTh ? "กิจกรรม" : "Event"}</th>
                  <th>{isTh ? "ฟอร์ม" : "Form"}</th>
                  <th style={{ whiteSpace: "nowrap" }}>{isTh ? "จบกิจกรรม" : "Event ended"}</th>
                  <th style={{ whiteSpace: "nowrap" }}>{isTh ? "สถานะ" : "Status"}</th>
                  <th style={{ whiteSpace: "nowrap", textAlign: "right" }}>{isTh ? "คำตอบ" : "Responses"}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((it) => (
                  <tr key={`${it.kind}-${it.id}`}>
                    <td style={{ fontWeight: 600, color: "var(--text-primary)" }}>{it.eventTitle}</td>
                    <td>
                      <p style={{ color: "var(--text-primary)" }}>{it.title}</p>
                      <p style={{ fontSize: 12, color: "var(--text-muted)" }}>{it.formType}</p>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDate(it.eventEndTime)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {statusBadge(it)}
                      {it.archivedAt && (
                        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                          {isTh ? "เก็บเมื่อ " : "Saved "}{fmtDate(it.archivedAt)}
                        </p>
                      )}
                    </td>
                    <td style={{ textAlign: "right", fontWeight: 700 }}>{it.submissionCount}</td>
                    <td style={{ textAlign: "right" }}>
                      <a
                        className="btn btn-sm btn-primary"
                        style={{ display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}
                        href={`/api/admin/form-archive/export?kind=${it.kind}&id=${it.id}`}
                      >
                        <Download size={14} /> Excel
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
