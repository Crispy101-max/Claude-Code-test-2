"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import type { DiscoveryEvent, Method, ProductRecord } from "@/lib/types";
import { RecordView } from "@/components/RecordView";
import { MethodBadge } from "@/components/Provenance";

const PROVENANCE_LEGEND: { method: Method; copy: string }[] = [
  { method: "structured_data", copy: "The site published it in machine-readable form. Quoted, not interpreted — the strongest thing in the record." },
  { method: "metadata", copy: "Taken from the page's own meta and OpenGraph tags. Reliable, but written for search engines rather than for you." },
  { method: "heuristic", copy: "Read off the page's structure — breadcrumbs, headings, the roles its links play." },
  { method: "model_inference", copy: "Concluded by reading the pages. The site does not state it outright, so it carries a quote and a confidence." },
];

interface Stage {
  id: string;
  label: string;
  status: "running" | "done" | "skipped" | "failed";
  detail?: string;
}

// Prefill helpers. Both are single-product pages that publish schema.org data,
// which is what this stage is built to read.
const EXAMPLES = [
  "https://www.patagonia.com/product/mens-better-sweater-fleece-jacket/25528.html",
  "https://shop.tesla.com/product/wall-connector",
];

function StageIcon({ status }: { status: Stage["status"] }) {
  if (status === "running") {
    return <span className="block h-2 w-2 animate-pulse-soft rounded-full bg-accent" />;
  }
  if (status === "done") {
    return (
      <svg viewBox="0 0 12 12" className="h-3 w-3 text-stated" aria-hidden fill="none">
        <path d="M2.5 6.4 4.8 8.7 9.5 3.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === "failed") {
    return (
      <svg viewBox="0 0 12 12" className="h-3 w-3 text-danger" aria-hidden fill="none">
        <path d="M3.2 3.2 8.8 8.8M8.8 3.2 3.2 8.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  return <span className="block h-2 w-2 rounded-full border border-line-strong" />;
}

export default function DiscoverPage() {
  const [url, setUrl] = useState("");
  const [running, setRunning] = useState(false);
  const [stages, setStages] = useState<Stage[]>([]);
  const [pages, setPages] = useState<{ url: string; role: string; ok: boolean }[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [record, setRecord] = useState<ProductRecord | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const reset = () => {
    setStages([]);
    setPages([]);
    setNotes([]);
    setError(null);
    setRecord(null);
  };

  const apply = useCallback((event: DiscoveryEvent) => {
    switch (event.type) {
      case "stage":
        setStages((prev) => {
          const next = [...prev];
          const at = next.findIndex((s) => s.id === event.id);
          const stage: Stage = { id: event.id, label: event.label, status: event.status, detail: event.detail };
          if (at >= 0) next[at] = stage;
          else next.push(stage);
          return next;
        });
        break;
      case "page":
        setPages((prev) => [...prev, { url: event.url, role: event.role, ok: event.ok }]);
        break;
      case "note":
        setNotes((prev) => [...prev, event.message]);
        break;
      case "error":
        setError(event.message);
        break;
    }
  }, []);

  async function discover(e: React.FormEvent) {
    e.preventDefault();
    if (running || !url.trim()) return;

    reset();
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/discover", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const detail = await res.json().catch(() => ({ error: "The run could not be started." }));
        throw new Error(detail.error ?? "The run could not be started.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let recordId: string | null = null;

      // The response is newline-delimited JSON; a chunk may split a line.
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as DiscoveryEvent;
          if (event.type === "done") recordId = event.recordId;
          else apply(event);
        }
      }

      if (recordId) {
        const detail = await fetch(`/api/records/${recordId}`);
        if (detail.ok) setRecord((await detail.json()).record as ProductRecord);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError(err instanceof Error ? err.message : "Something went wrong.");
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }

  const showConsole = running || stages.length > 0 || error;

  return (
    <div className="space-y-8">
      {/* ---- Ask ---- */}
      <section className="mx-auto max-w-2xl pt-4 text-center">
        <h1 className="text-[30px] font-semibold leading-tight tracking-tight text-ink sm:text-[36px]">
          One product URL in.
          <br />
          <span className="text-ink-muted">A record you can hold the rest to.</span>
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-[14px] leading-relaxed text-ink-soft">
          Discovery reads the product page and the pages around it, then writes down what it found — pricing, range,
          policies, leadership, locations, category and competitors — with the source and a quote behind every line.
        </p>

        <form onSubmit={discover} className="mt-7">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={running}
              placeholder="https://example.com/products/the-thing"
              aria-label="Product URL"
              className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-4 py-3 font-mono text-[13px] text-ink shadow-sm transition-colors placeholder:text-ink-muted focus:border-accent disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={running || !url.trim()}
              className="shrink-0 rounded-lg bg-accent px-6 py-3 text-[14px] font-medium text-surface shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {running ? "Discovering…" : "Discover"}
            </button>
          </div>
        </form>

        {!showConsole && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[12px] text-ink-muted">
            <span>Try</span>
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => setUrl(example)}
                className="max-w-[24ch] truncate rounded-md bg-sunken px-2 py-1 font-mono text-[11px] text-ink-soft transition-colors hover:text-accent"
              >
                {new URL(example).host}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* ---- How to read a record ---- */}
      {!showConsole && !record && (
        <section className="mx-auto max-w-4xl pt-6">
          <h2 className="text-center text-[12px] font-medium uppercase tracking-wider text-ink-muted">
            Every line is labelled with where it came from
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PROVENANCE_LEGEND.map((item) => (
              <div key={item.method} className="rounded-xl border border-line bg-surface p-4">
                <MethodBadge method={item.method} />
                <p className="mt-2.5 text-[12px] leading-relaxed text-ink-soft">{item.copy}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-center text-[12px] leading-relaxed text-ink-muted">
            Nothing arrives verified. A fact is a lead until someone checks it, and the record says plainly what it
            could not establish.
          </p>
        </section>
      )}

      {/* ---- Run console ---- */}
      {showConsole && (
        <section className="mx-auto max-w-2xl animate-rise overflow-hidden rounded-xl border border-line bg-surface">
          <ol className="divide-y divide-line">
            {stages.map((stage) => (
              <li key={stage.id} className="flex items-center gap-3 px-5 py-3">
                <span className="flex h-3 w-3 shrink-0 items-center justify-center">
                  <StageIcon status={stage.status} />
                </span>
                <span className="text-[13px] font-medium text-ink">{stage.label}</span>
                {stage.detail && (
                  <span className="ml-auto truncate pl-3 text-right text-[12px] text-ink-muted">{stage.detail}</span>
                )}
              </li>
            ))}
          </ol>

          {pages.length > 0 && (
            <div className="border-t border-line bg-sunken px-5 py-3">
              <ul className="space-y-1">
                {pages.slice(-8).map((p, i) => (
                  <li key={`${p.url}-${i}`} className="flex items-center gap-2 font-mono text-[11px]">
                    <span className={p.ok ? "text-stated" : "text-ink-muted"}>{p.ok ? "✓" : "—"}</span>
                    <span className="w-20 shrink-0 text-ink-muted">{p.role}</span>
                    <span className="truncate text-ink-soft">{p.url}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {notes.map((note, i) => (
            <p key={i} className="border-t border-line px-5 py-2.5 text-[12px] text-ink-muted">
              {note}
            </p>
          ))}

          {error && (
            <p className="border-t border-line bg-danger-soft px-5 py-3 text-[13px] text-danger">{error}</p>
          )}
        </section>
      )}

      {/* ---- Result ---- */}
      {record && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[12px] text-ink-muted">
              Saved. Nothing here is verified until someone says so.
            </p>
            <Link href={`/records/${record.id}`} className="text-[12px] text-accent hover:underline">
              Open the stored record →
            </Link>
          </div>
          <RecordView record={record} />
        </div>
      )}
    </div>
  );
}
