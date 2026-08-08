"use client";

import { useState } from "react";
import type { Fact, VerificationStatus } from "@/lib/types";
import { ConfidenceDots, MethodBadge, SourceLink, StatusBadge } from "./Provenance";

/**
 * One fact, with its evidence one click away and review controls in reach.
 *
 * The correction box writes alongside the extracted value rather than
 * replacing it, and the row keeps showing what the machine originally said —
 * a reviewer should always be able to see what they overruled.
 */
export function FactRow({ fact }: { fact: Fact }) {
  const [status, setStatus] = useState<VerificationStatus>(fact.verificationStatus);
  const [corrected, setCorrected] = useState(fact.correctedValue ?? "");
  const [showEvidence, setShowEvidence] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(next: VerificationStatus, correctedValue?: string) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/facts/${fact.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: next, correctedValue: correctedValue ?? null }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Could not save.");
      setStatus(next);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  const displayValue = status === "corrected" && corrected ? corrected : fact.value;
  const wasCorrected = status === "corrected" && corrected && corrected !== fact.value;

  return (
    <div className="group grid grid-cols-1 gap-x-6 gap-y-1.5 border-b border-line px-5 py-3.5 last:border-b-0 sm:grid-cols-[minmax(9rem,14rem)_1fr]">
      <div className="pt-0.5 text-[13px] font-medium text-ink-soft">{fact.label}</div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-start gap-x-2.5 gap-y-1.5">
          <span
            className={`text-[14px] leading-snug ${status === "rejected" ? "text-ink-muted line-through" : "text-ink"}`}
          >
            {displayValue}
          </span>
          <span className="flex items-center gap-2 pt-0.5">
            <MethodBadge method={fact.method} />
            <ConfidenceDots confidence={fact.confidence} />
            <StatusBadge status={status} />
          </span>
        </div>

        {wasCorrected && (
          <p className="mt-1 text-[12px] text-ink-muted">
            Extraction originally read: <span className="text-ink-soft">{fact.value}</span>
          </p>
        )}

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <SourceLink url={fact.sourceUrl} />
          {fact.evidence && (
            <button
              type="button"
              onClick={() => setShowEvidence((v) => !v)}
              className="text-ink-muted transition-colors hover:text-accent"
            >
              {showEvidence ? "Hide evidence" : "Show evidence"}
            </button>
          )}
          <span className="flex items-center gap-3 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            <button
              type="button"
              disabled={saving}
              onClick={() => submit(status === "verified" ? "unverified" : "verified")}
              className="text-ink-muted transition-colors hover:text-stated disabled:opacity-40"
            >
              {status === "verified" ? "Unverify" : "Verify"}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => setEditing((v) => !v)}
              className="text-ink-muted transition-colors hover:text-accent disabled:opacity-40"
            >
              Correct
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => submit(status === "rejected" ? "unverified" : "rejected")}
              className="text-ink-muted transition-colors hover:text-danger disabled:opacity-40"
            >
              {status === "rejected" ? "Restore" : "Reject"}
            </button>
          </span>
        </div>

        {showEvidence && fact.evidence && (
          <blockquote className="mt-2 animate-rise rounded-md border-l-2 border-line-strong bg-sunken px-3 py-2 font-mono text-[12px] leading-relaxed text-ink-soft">
            {fact.evidence}
          </blockquote>
        )}

        {editing && (
          <div className="mt-2 flex animate-rise flex-wrap items-center gap-2">
            <input
              value={corrected}
              onChange={(e) => setCorrected(e.target.value)}
              placeholder={fact.value}
              className="min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-ink-muted"
            />
            <button
              type="button"
              disabled={saving || !corrected.trim()}
              onClick={() => submit("corrected", corrected.trim())}
              className="rounded-md bg-accent px-3 py-1.5 text-[12px] font-medium text-surface disabled:opacity-40"
            >
              Save correction
            </button>
          </div>
        )}

        {error && <p className="mt-1.5 text-[12px] text-danger">{error}</p>}
      </div>
    </div>
  );
}
