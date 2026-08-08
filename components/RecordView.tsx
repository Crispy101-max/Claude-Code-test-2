"use client";

import { FACT_GROUPS, type ProductRecord } from "@/lib/types";
import { FactRow } from "./FactRow";
import { ConfidenceDots, MethodBadge, SourceLink } from "./Provenance";

function Panel({
  title,
  blurb,
  count,
  children,
}: {
  title: string;
  blurb?: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface">
      <header className="flex items-baseline justify-between gap-4 border-b border-line px-5 py-3">
        <div>
          <h2 className="text-[13px] font-semibold tracking-tight text-ink">{title}</h2>
          {blurb && <p className="mt-0.5 text-[12px] text-ink-muted">{blurb}</p>}
        </div>
        {count !== undefined && <span className="shrink-0 font-mono text-[11px] text-ink-muted">{count}</span>}
      </header>
      {children}
    </section>
  );
}

export function RecordView({ record }: { record: ProductRecord }) {
  const grouped = FACT_GROUPS.map((group) => ({
    ...group,
    facts: record.facts.filter((f) => f.group === group.id),
  })).filter((g) => g.facts.length > 0);

  const stated = record.facts.filter((f) => f.method === "structured_data" || f.method === "metadata").length;
  const inferred = record.facts.filter((f) => f.method === "model_inference").length;
  const pagesRead = record.pages.filter((p) => p.fetched).length;

  return (
    <div className="space-y-5">
      {/* ---- Header ---- */}
      <section className="animate-rise overflow-hidden rounded-xl border border-line bg-surface">
        <div className="px-6 py-5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-[22px] font-semibold leading-tight tracking-tight text-ink">
              {record.productName ?? "Unnamed product"}
            </h1>
            {record.brand && <span className="text-[14px] text-ink-muted">by {record.brand}</span>}
          </div>

          {record.category && (
            <p className="mt-1.5 inline-flex items-center rounded-full bg-accent-soft px-2.5 py-0.5 text-[12px] font-medium text-accent-ink">
              {record.category}
            </p>
          )}

          {record.summary && (
            <p className="mt-3 max-w-3xl text-[14px] leading-relaxed text-ink-soft">{record.summary}</p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono text-[11px] text-ink-muted">
            <a
              href={record.finalUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="max-w-[46ch] truncate underline decoration-line-strong underline-offset-2 hover:text-accent"
            >
              {record.finalUrl}
            </a>
            <span>{new Date(record.createdAt).toLocaleString()}</span>
            <span>{record.extractorVersion}</span>
            {record.modelUsed && <span>{record.modelUsed}</span>}
          </div>
        </div>

        <dl className="grid grid-cols-2 divide-x divide-line border-t border-line bg-sunken sm:grid-cols-4">
          {[
            { label: "Facts", value: record.facts.length },
            { label: "Stated by the site", value: stated },
            { label: "Inferred", value: inferred },
            { label: "Pages read", value: pagesRead },
          ].map((stat) => (
            <div key={stat.label} className="px-5 py-3">
              <dd className="text-[19px] font-semibold tabular-nums leading-none text-ink">{stat.value}</dd>
              <dt className="mt-1 text-[11px] text-ink-muted">{stat.label}</dt>
            </div>
          ))}
        </dl>
      </section>

      {/* ---- Facts by group ---- */}
      {grouped.map((group) => (
        <Panel key={group.id} title={group.title} blurb={group.blurb} count={group.facts.length}>
          <div>
            {group.facts.map((fact) => (
              <FactRow key={fact.id} fact={fact} />
            ))}
          </div>
        </Panel>
      ))}

      {/* ---- Competitors ---- */}
      {record.competitors.length > 0 && (
        <Panel
          title="Competitor set"
          blurb="Brands a buyer would realistically consider instead. Unquoted entries come from the model's own knowledge, not this site."
          count={record.competitors.length}
        >
          <ul>
            {record.competitors.map((c) => (
              <li key={c.id} className="border-b border-line px-5 py-3.5 last:border-b-0">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                  <span className="text-[14px] font-medium text-ink">{c.name}</span>
                  {c.domain && <span className="font-mono text-[11px] text-ink-muted">{c.domain}</span>}
                  <span className="flex items-center gap-2">
                    <MethodBadge method={c.method} />
                    <ConfidenceDots confidence={c.confidence} />
                  </span>
                </div>
                {c.rationale && <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-ink-soft">{c.rationale}</p>}
                {c.evidence && (
                  <blockquote className="mt-2 border-l-2 border-line-strong pl-3 font-mono text-[12px] text-ink-muted">
                    {c.evidence}
                  </blockquote>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {/* ---- Site structure ---- */}
      {record.pages.length > 0 && (
        <Panel
          title="Site structure"
          blurb="Pages found while building this record, and whether they were read."
          count={record.pages.length}
        >
          <ul className="divide-y divide-line">
            {record.pages.map((p, i) => (
              <li key={`${p.url}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5">
                <span className="w-24 shrink-0 text-[12px] font-medium text-ink-soft">{p.role}</span>
                <SourceLink url={p.url} />
                <span className="text-[11px] text-ink-muted">{p.discoveredVia}</span>
                <span
                  className={`ml-auto shrink-0 text-[11px] ${p.fetched ? "text-stated" : "text-ink-muted"}`}
                >
                  {p.fetched ? `read · ${p.statusCode ?? "ok"}` : "not read"}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {/* ---- Gaps ---- */}
      {record.gaps.length > 0 && (
        <Panel
          title="What this record does not establish"
          blurb="Stated plainly, because a missing fact a client believes is present is worse than one they know is missing."
          count={record.gaps.length}
        >
          <ul className="divide-y divide-line">
            {record.gaps.map((gap, i) => (
              <li key={i} className="px-5 py-2.5 text-[13px] leading-relaxed text-ink-soft">
                {gap}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
