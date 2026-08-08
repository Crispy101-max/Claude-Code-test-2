import type { Confidence, Method, VerificationStatus } from "@/lib/types";

/**
 * Provenance is the product, so it gets first-class visual treatment rather
 * than a tooltip. The label says in plain English where a value came from —
 * "the site states this" reads very differently from "we inferred this", and
 * a client needs to see that difference without being taught a legend.
 */
const METHOD_COPY: Record<Method, { label: string; explain: string; className: string }> = {
  structured_data: {
    label: "Stated by the site",
    explain: "Published by the site in machine-readable form (schema.org). Quoted, not interpreted.",
    className: "bg-stated-soft text-stated",
  },
  metadata: {
    label: "Page metadata",
    explain: "Taken from the page's own meta or OpenGraph tags.",
    className: "bg-meta-soft text-meta",
  },
  heuristic: {
    label: "Derived from structure",
    explain: "Read from the page's structure — headings, breadcrumbs, link roles.",
    className: "bg-derived-soft text-derived",
  },
  model_inference: {
    label: "Inferred",
    explain: "Concluded by reading the page. The page does not state it outright.",
    className: "bg-inferred-soft text-inferred",
  },
};

export function MethodBadge({ method }: { method: Method }) {
  const copy = METHOD_COPY[method];
  return (
    <span
      title={copy.explain}
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${copy.className}`}
    >
      {copy.label}
    </span>
  );
}

const CONFIDENCE_COPY: Record<Confidence, string> = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence — treat as a lead, not a fact",
};

/**
 * A three-segment meter rather than three dots — dots at this size read as an
 * ellipsis sitting in the sentence, which is the last thing a confidence
 * indicator should look like.
 */
export function ConfidenceDots({ confidence }: { confidence: Confidence }) {
  const filled = confidence === "high" ? 3 : confidence === "medium" ? 2 : 1;
  return (
    <span
      title={CONFIDENCE_COPY[confidence]}
      aria-label={CONFIDENCE_COPY[confidence]}
      className="inline-flex shrink-0 items-center gap-[2px]"
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={`block h-[3px] w-[6px] rounded-[1px] ${i < filled ? "bg-ink-muted" : "bg-line-strong"}`}
        />
      ))}
    </span>
  );
}

const STATUS_COPY: Record<VerificationStatus, { label: string; className: string } | null> = {
  unverified: null,
  verified: { label: "Verified", className: "bg-stated-soft text-stated" },
  corrected: { label: "Corrected", className: "bg-derived-soft text-derived" },
  rejected: { label: "Rejected", className: "bg-danger-soft text-danger" },
};

export function StatusBadge({ status }: { status: VerificationStatus }) {
  const copy = STATUS_COPY[status];
  if (!copy) return null;
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${copy.className}`}>
      {copy.label}
    </span>
  );
}

export function SourceLink({ url }: { url: string | null }) {
  if (!url) return null;
  let display: string;
  try {
    const parsed = new URL(url);
    display = parsed.pathname === "/" ? parsed.host : parsed.pathname;
  } catch {
    display = url;
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      title={url}
      className="max-w-[22ch] truncate font-mono text-[11px] text-ink-muted underline decoration-line-strong underline-offset-2 transition-colors hover:text-accent"
    >
      {display}
    </a>
  );
}
