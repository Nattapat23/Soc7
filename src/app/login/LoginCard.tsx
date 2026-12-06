"use client";

import { signIn } from "next-auth/react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";

function GoogleIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
  );
}

// Plain sign-in screen: one card, one Google button, no landing page.
export function LoginCard({ authError }: { authError: string | null }) {
  const { t } = useLanguage();

  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        background: "var(--bg-base, #0b0b0f)",
      }}
    >
      <div
        className="flex flex-col gap-6 w-full"
        style={{
          maxWidth: 420,
          padding: "36px 28px",
          borderRadius: 24,
          background: "var(--bg-surface)",
          border: "1px solid var(--border-subtle)",
          textAlign: "center",
        }}
      >
        <div className="flex flex-col gap-2">
          <h1 style={{ fontSize: 28, fontWeight: 900, letterSpacing: "-0.02em", color: "var(--text-primary)" }}>
            {t.signInBtn}
          </h1>
          <p style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6 }}>{t.accessDashboard}</p>
        </div>

        {authError && (
          <div
            role="alert"
            className="flex flex-col gap-2 text-left"
            style={{
              background: "rgba(239,68,68,0.1)",
              border: "1px solid rgba(239,68,68,0.35)",
              borderRadius: 14,
              padding: "14px 16px",
            }}
          >
            <div className="flex items-center gap-2">
              <AlertTriangle size={16} style={{ color: "#f87171", flexShrink: 0 }} />
              <span style={{ fontSize: 14, fontWeight: 800, color: "#f87171" }}>{t.signInErrorTitle}</span>
            </div>
            <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0 }}>{t.signInErrorBody}</p>
            <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0 }}>{t.signInErrorHint}</p>
          </div>
        )}

        <button
          onClick={() => signIn("google", { callbackUrl: "/dashboard" })}
          className="btn btn-primary btn-full touch-target"
          style={{ height: 56, borderRadius: 16, fontSize: 16, gap: 12 }}
        >
          <GoogleIcon />
          {t.signInBtn}
        </button>

        <Link
          href="/dashboard"
          className="flex items-center justify-center gap-2"
          style={{ fontSize: 13, color: "var(--text-muted)" }}
        >
          <ArrowLeft size={14} /> {t.backToEvents}
        </Link>
      </div>
    </main>
  );
}
