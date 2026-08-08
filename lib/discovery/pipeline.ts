/**
 * The discovery run.
 *
 * One product URL in; one stored ground-truth record out. The pipeline is an
 * async generator so the browser can watch it happen — each stage reports as
 * it starts and finishes, and a failure in an optional stage degrades the
 * record rather than ending the run.
 *
 * The fetch budget is fixed by construction: the product page, robots.txt, the
 * homepage, and at most eight context pages. Discovery never becomes a crawl.
 */

import { randomUUID } from "node:crypto";
import { EXTRACTOR_VERSION, type DiscoveryEvent, type Fact, type PageRole, type ProductRecord, type SitePage } from "../types";
import { FetchRejected, assertFetchable, safeFetch } from "../net/fetcher";
import { parseHtml, type ParsedPage } from "./html";
import { extractStructuredFacts } from "./structured";
import { crawlerDirectives, selectContextPages, sitemapsFromRobots } from "./classify";
import { isModelConfigured, synthesise, type ModelPageInput } from "./model";
import { createRun, finishRun, recordPage, saveRecord } from "../db";

const CONTEXT_PAGE_BUDGET = 8;

function factOf(input: {
  group: Fact["group"];
  label: string;
  value: string;
  method: Fact["method"];
  confidence: Fact["confidence"];
  sourceUrl: string | null;
  evidence?: string | null;
}): Fact {
  return {
    id: randomUUID(),
    ...input,
    evidence: input.evidence ?? null,
    verificationStatus: "unverified",
    correctedValue: null,
    reviewerNote: null,
    reviewedAt: null,
  };
}

/**
 * Keeps the most direct source when two facts assert the same thing.
 * Structured data beats metadata beats heuristics beats the model.
 */
export function dedupeFacts(facts: Fact[]): Fact[] {
  const rank: Record<Fact["method"], number> = {
    structured_data: 0,
    metadata: 1,
    heuristic: 2,
    model_inference: 3,
  };
  const best = new Map<string, Fact>();
  for (const fact of facts) {
    const key = `${fact.group}::${fact.label.toLowerCase()}`;
    const existing = best.get(key);
    if (!existing || rank[fact.method] < rank[existing.method]) best.set(key, fact);
  }
  return [...best.values()];
}

export async function* runDiscovery(inputUrl: string): AsyncGenerator<DiscoveryEvent> {
  const runId = createRun(inputUrl, EXTRACTOR_VERSION);
  const sitePages: SitePage[] = [];
  const facts: Fact[] = [];
  let modelUsed: string | null = null;

  try {
    // ---- Stage 1: validate the URL before touching the network -------------
    yield { type: "stage", id: "validate", label: "Checking the URL", status: "running" };
    let target: URL;
    try {
      target = assertFetchable(inputUrl);
    } catch (err) {
      const message = err instanceof FetchRejected ? err.message : "That URL could not be used.";
      yield { type: "stage", id: "validate", label: "Checking the URL", status: "failed", detail: message };
      finishRun(runId, { status: "failed", error: message });
      yield { type: "error", message };
      return;
    }
    yield { type: "stage", id: "validate", label: "Checking the URL", status: "done", detail: target.host };

    // ---- Stage 2: the product page itself ----------------------------------
    yield { type: "stage", id: "product", label: "Reading the product page", status: "running" };
    let productPage: ParsedPage;
    let finalUrl: string;
    try {
      const res = await safeFetch(target.toString());
      finalUrl = res.finalUrl;
      productPage = parseHtml(res.body, res.finalUrl);
      recordPage({
        runId,
        url: target.toString(),
        finalUrl: res.finalUrl,
        role: "product",
        statusCode: res.status,
        contentType: res.contentType,
        bytes: res.bytes,
        title: productPage.title,
        rawHtml: res.body,
      });
      sitePages.push({
        url: res.finalUrl,
        role: "product",
        title: productPage.title,
        discoveredVia: "supplied by the operator",
        fetched: true,
        statusCode: res.status,
      });
      yield { type: "page", url: res.finalUrl, role: "product", status: res.status, ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : "The product page could not be read.";
      yield { type: "stage", id: "product", label: "Reading the product page", status: "failed", detail: message };
      finishRun(runId, { status: "failed", error: message });
      yield { type: "error", message };
      return;
    }

    const { facts: structuredFacts, productName, brand } = extractStructuredFacts(productPage);
    facts.push(...structuredFacts);
    yield {
      type: "stage",
      id: "product",
      label: "Reading the product page",
      status: "done",
      detail: `${structuredFacts.length} facts stated by the page itself`,
    };

    const origin = new URL(finalUrl);

    // ---- Stage 3: map the site ---------------------------------------------
    yield { type: "stage", id: "structure", label: "Mapping the site", status: "running" };
    const candidates = selectContextPages(productPage.links, origin.host, "linked from the product page");

    // robots.txt tells us about sitemaps and AI crawler access. Best effort.
    try {
      const robots = await safeFetch(new URL("/robots.txt", origin).toString(), { accept: "text/plain" });
      sitePages.push({
        url: robots.finalUrl,
        role: "robots",
        title: "robots.txt",
        discoveredVia: "well-known path",
        fetched: true,
        statusCode: robots.status,
      });
      for (const sitemap of sitemapsFromRobots(robots.body)) {
        sitePages.push({
          url: sitemap,
          role: "sitemap",
          title: "Sitemap",
          discoveredVia: "declared in robots.txt",
          fetched: false,
          statusCode: null,
        });
      }
      const directives = crawlerDirectives(robots.body);
      if (directives.length > 0) {
        facts.push(
          factOf({
            group: "identity",
            label: "AI crawler directives",
            value: directives.map((d) => `${d.agent}: ${d.disallowed ? "blocked" : "allowed"}`).join("; "),
            method: "structured_data",
            confidence: "high",
            sourceUrl: robots.finalUrl,
            evidence: "Named user-agent blocks in robots.txt",
          }),
        );
      }
    } catch {
      yield { type: "note", level: "info", message: "No readable robots.txt — sitemap and crawler access unknown." };
    }

    // The homepage usually links to about/leadership pages the product page does not.
    if (origin.pathname !== "/") {
      try {
        const home = await safeFetch(origin.origin);
        const homePage = parseHtml(home.body, home.finalUrl);
        recordPage({
          runId,
          url: origin.origin,
          finalUrl: home.finalUrl,
          role: "home",
          statusCode: home.status,
          contentType: home.contentType,
          bytes: home.bytes,
          title: homePage.title,
          rawHtml: home.body,
        });
        sitePages.push({
          url: home.finalUrl,
          role: "home",
          title: homePage.title,
          discoveredVia: "site root",
          fetched: true,
          statusCode: home.status,
        });
        yield { type: "page", url: home.finalUrl, role: "home", status: home.status, ok: true };

        const known = new Set(candidates.map((c) => c.url));
        for (const extra of selectContextPages(homePage.links, origin.host, "linked from the homepage")) {
          if (!known.has(extra.url) && !candidates.some((c) => c.role === extra.role)) candidates.push(extra);
        }
      } catch {
        yield { type: "note", level: "info", message: "The homepage could not be read; using product-page links only." };
      }
    }

    const shortlist = candidates.slice(0, CONTEXT_PAGE_BUDGET);
    yield {
      type: "stage",
      id: "structure",
      label: "Mapping the site",
      status: "done",
      detail: `${shortlist.length} supporting pages identified`,
    };

    // ---- Stage 4: fetch the supporting pages -------------------------------
    yield { type: "stage", id: "context", label: "Reading supporting pages", status: "running" };
    const contextPages: ModelPageInput[] = [];
    for (const candidate of shortlist) {
      try {
        const res = await safeFetch(candidate.url);
        const parsed = parseHtml(res.body, res.finalUrl);
        recordPage({
          runId,
          url: candidate.url,
          finalUrl: res.finalUrl,
          role: candidate.role,
          statusCode: res.status,
          contentType: res.contentType,
          bytes: res.bytes,
          title: parsed.title,
          rawHtml: res.body,
        });
        sitePages.push({
          url: res.finalUrl,
          role: candidate.role,
          title: parsed.title,
          discoveredVia: candidate.discoveredVia,
          fetched: true,
          statusCode: res.status,
        });
        contextPages.push({ url: res.finalUrl, role: candidate.role, title: parsed.title, text: parsed.text });
        yield { type: "page", url: res.finalUrl, role: candidate.role, status: res.status, ok: true };
      } catch (err) {
        const status = err instanceof FetchRejected && err.reason === "status" ? null : null;
        sitePages.push({
          url: candidate.url,
          role: candidate.role,
          title: null,
          discoveredVia: candidate.discoveredVia,
          fetched: false,
          statusCode: status,
        });
        yield { type: "page", url: candidate.url, role: candidate.role, status, ok: false };
      }
    }
    yield {
      type: "stage",
      id: "context",
      label: "Reading supporting pages",
      status: "done",
      detail: `${contextPages.length} of ${shortlist.length} read`,
    };

    // ---- Stage 5: synthesis -------------------------------------------------
    let summary: string | null = null;
    let category: string | null = null;
    let gaps: string[] = [];
    const competitors: ProductRecord["competitors"] = [];

    if (!isModelConfigured()) {
      yield {
        type: "stage",
        id: "synthesis",
        label: "Interpreting the evidence",
        status: "skipped",
        detail: "No ANTHROPIC_API_KEY set — reporting only what the pages state outright",
      };
      gaps = [
        "Commercial category, taxonomy and competitor set were not derived: the synthesis pass needs ANTHROPIC_API_KEY.",
      ];
    } else {
      yield { type: "stage", id: "synthesis", label: "Interpreting the evidence", status: "running" };
      try {
        const result = await synthesise(
          { url: finalUrl, role: "product", title: productPage.title, text: productPage.text },
          contextPages,
        );
        facts.push(...result.facts);
        competitors.push(...result.competitors);
        summary = result.summary;
        category = result.category;
        gaps = result.gaps;
        modelUsed = result.modelUsed;
        yield {
          type: "stage",
          id: "synthesis",
          label: "Interpreting the evidence",
          status: "done",
          detail: `${result.facts.length} further facts, ${result.competitors.length} competitors`,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "The synthesis pass failed.";
        // A failed model call costs us interpretation, not the record.
        yield { type: "stage", id: "synthesis", label: "Interpreting the evidence", status: "failed", detail: message };
        gaps = [`The synthesis pass did not complete: ${message}`];
      }
    }

    // ---- Stage 6: persist ---------------------------------------------------
    yield { type: "stage", id: "persist", label: "Saving the record", status: "running" };
    const recordId = randomUUID();
    const deduped = dedupeFacts(facts);

    saveRecord({
      id: recordId,
      runId,
      inputUrl,
      finalUrl,
      host: origin.host,
      productName,
      brand,
      category,
      summary,
      modelUsed,
      extractorVersion: EXTRACTOR_VERSION,
      facts: deduped,
      competitors,
      pages: sitePages,
      gaps,
    });

    finishRun(runId, { status: "complete", finalUrl, host: origin.host, modelUsed });
    yield {
      type: "stage",
      id: "persist",
      label: "Saving the record",
      status: "done",
      detail: `${deduped.length} facts stored`,
    };
    yield { type: "done", recordId };
  } catch (err) {
    const message = err instanceof Error ? err.message : "The discovery run failed unexpectedly.";
    finishRun(runId, { status: "failed", error: message });
    yield { type: "error", message };
  }
}

export type { PageRole };
