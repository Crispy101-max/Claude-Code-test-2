/**
 * The product ground-truth record.
 *
 * Every assertion the system makes about a product is a `Fact`, and every Fact
 * carries how it was obtained. That is the whole point of this stage: later
 * stages check their claims against this record, so a value with no provenance
 * is worth less than no value at all.
 */

/** How a fact was obtained. Ordered most to least direct. */
export type Method =
  /** schema.org JSON-LD or microdata published by the site itself */
  | "structured_data"
  /** OpenGraph / Twitter / standard meta tags */
  | "metadata"
  /** derived from page structure — headings, breadcrumbs, link roles */
  | "heuristic"
  /** the model read the page and concluded this; it is not stated outright */
  | "model_inference";

export type Confidence = "high" | "medium" | "low";

/** Review state. Nothing is `verified` until a human says so. */
export type VerificationStatus = "unverified" | "verified" | "corrected" | "rejected";

export type FactGroup =
  | "identity"
  | "category"
  | "taxonomy"
  | "pricing"
  | "availability"
  | "range"
  | "attributes"
  | "policies"
  | "leadership"
  | "locations";

export const FACT_GROUPS: { id: FactGroup; title: string; blurb: string }[] = [
  { id: "identity", title: "Product identity", blurb: "What this product is called and who makes it." },
  { id: "category", title: "Category", blurb: "The commercial category buyers would shop it in." },
  { id: "taxonomy", title: "Taxonomy", blurb: "Where the product sits in the site's own hierarchy." },
  { id: "pricing", title: "Pricing", blurb: "What it costs, and on what terms." },
  { id: "availability", title: "Availability", blurb: "Whether it can be bought, and how it arrives." },
  { id: "range", title: "Product range", blurb: "Variants and siblings within the same product family." },
  { id: "attributes", title: "Attributes", blurb: "Material product claims and specifications." },
  { id: "policies", title: "Policies", blurb: "Returns, warranty, delivery and terms that apply." },
  { id: "leadership", title: "Leadership", blurb: "Named people accountable for the business." },
  { id: "locations", title: "Locations & markets", blurb: "Where the business operates and ships." },
];

export interface Fact {
  id: string;
  group: FactGroup;
  /** Short human label, e.g. "List price". Plain English, not a field name. */
  label: string;
  value: string;
  method: Method;
  confidence: Confidence;
  /** Page the fact came from. Null only when no single page is responsible. */
  sourceUrl: string | null;
  /** Verbatim snippet supporting the value. Never paraphrased. */
  evidence: string | null;
  verificationStatus: VerificationStatus;
  /** Human correction. The original `value` is never overwritten. */
  correctedValue: string | null;
  reviewerNote: string | null;
  reviewedAt: string | null;
}

export interface Competitor {
  id: string;
  name: string;
  domain: string | null;
  /** Why the model believes this is a competitor for *this product*. */
  rationale: string;
  confidence: Confidence;
  method: Method;
  sourceUrl: string | null;
  evidence: string | null;
  verificationStatus: VerificationStatus;
}

/** A page found while mapping the site, with the role we believe it plays. */
export type PageRole =
  | "product"
  | "home"
  | "collection"
  | "pricing"
  | "about"
  | "leadership"
  | "contact"
  | "locations"
  | "returns"
  | "shipping"
  | "warranty"
  | "privacy"
  | "terms"
  | "faq"
  | "documentation"
  | "sitemap"
  | "robots"
  | "other";

export interface SitePage {
  url: string;
  role: PageRole;
  title: string | null;
  /** How the page was found: a link on the product page, robots.txt, etc. */
  discoveredVia: string;
  fetched: boolean;
  statusCode: number | null;
}

export interface ProductRecord {
  id: string;
  inputUrl: string;
  finalUrl: string;
  host: string;
  productName: string | null;
  brand: string | null;
  category: string | null;
  summary: string | null;
  /** Whether the model synthesis pass ran, and on what. */
  modelUsed: string | null;
  extractorVersion: string;
  createdAt: string;
  facts: Fact[];
  competitors: Competitor[];
  pages: SitePage[];
  /** Things the system looked for and could not establish. */
  gaps: string[];
}

export const EXTRACTOR_VERSION = "discovery-1.0.0";

/** Progress events streamed to the browser while a discovery run executes. */
export type DiscoveryEvent =
  | { type: "stage"; id: string; label: string; status: "running" | "done" | "skipped" | "failed"; detail?: string }
  | { type: "page"; url: string; role: PageRole; status: number | null; ok: boolean }
  | { type: "note"; level: "info" | "warn"; message: string }
  | { type: "done"; recordId: string }
  | { type: "error"; message: string };
