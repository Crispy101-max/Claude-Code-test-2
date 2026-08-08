/**
 * Turns a fetched HTML page into the structured pieces the rest of discovery
 * works from. Nothing here interprets the content commercially — it only
 * separates what the page *states* (structured data, meta) from what it merely
 * *contains* (text), so later stages can label provenance honestly.
 */

import * as cheerio from "cheerio";

export interface PageLink {
  url: string;
  text: string;
}

export interface ParsedPage {
  url: string;
  title: string | null;
  description: string | null;
  canonical: string | null;
  lang: string | null;
  /** All JSON-LD objects found, flattened out of arrays and @graph wrappers. */
  jsonLd: Record<string, unknown>[];
  /** OpenGraph and Twitter card properties, keyed without the prefix. */
  openGraph: Record<string, string>;
  meta: Record<string, string>;
  headings: { level: number; text: string }[];
  breadcrumbs: string[];
  links: PageLink[];
  /** Readable body text with chrome removed, capped for model input. */
  text: string;
}

const TEXT_CAP = 14_000;

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Flattens JSON-LD: top-level arrays, @graph containers and nested nodes. */
function flattenJsonLd(node: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (depth > 6 || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) flattenJsonLd(item, out, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj["@graph"])) {
    for (const item of obj["@graph"] as unknown[]) flattenJsonLd(item, out, depth + 1);
  }
  if (obj["@type"]) out.push(obj);
  // Nested typed objects (offers, brand, aggregateRating) are useful on their own.
  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") flattenJsonLd(value, out, depth + 1);
  }
}

export function parseHtml(html: string, pageUrl: string): ParsedPage {
  const $ = cheerio.load(html);
  const base = new URL(pageUrl);

  const jsonLd: Record<string, unknown>[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    try {
      flattenJsonLd(JSON.parse(raw), jsonLd);
    } catch {
      // Malformed JSON-LD is common in the wild. Skip it rather than fail the run.
    }
  });

  const openGraph: Record<string, string> = {};
  const meta: Record<string, string> = {};
  $("meta").each((_, el) => {
    const property = $(el).attr("property") ?? $(el).attr("name");
    const content = $(el).attr("content");
    if (!property || !content) return;
    const key = property.toLowerCase();
    if (key.startsWith("og:") || key.startsWith("product:") || key.startsWith("twitter:")) {
      openGraph[key] = collapse(content);
    } else {
      meta[key] = collapse(content);
    }
  });

  const headings: { level: number; text: string }[] = [];
  $("h1, h2, h3").each((_, el) => {
    const text = collapse($(el).text());
    if (text) headings.push({ level: Number(el.tagName.slice(1)), text: text.slice(0, 200) });
  });

  // Breadcrumbs: prefer the marked-up list, fall back to a labelled nav.
  const breadcrumbs: string[] = [];
  const crumbList = jsonLd.find((n) => n["@type"] === "BreadcrumbList");
  if (crumbList && Array.isArray(crumbList.itemListElement)) {
    for (const item of crumbList.itemListElement as Record<string, unknown>[]) {
      const name =
        typeof item?.name === "string"
          ? item.name
          : typeof (item?.item as Record<string, unknown>)?.name === "string"
            ? ((item.item as Record<string, unknown>).name as string)
            : null;
      if (name) breadcrumbs.push(collapse(name));
    }
  }
  if (breadcrumbs.length === 0) {
    $('nav[aria-label*="readcrumb"] a, .breadcrumb a, .breadcrumbs a, [class*="breadcrumb"] a').each((_, el) => {
      const text = collapse($(el).text());
      if (text && text.length < 80) breadcrumbs.push(text);
    });
  }

  const links: PageLink[] = [];
  const seen = new Set<string>();
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (!href || href.startsWith("#") || href.startsWith("javascript:") || href.startsWith("mailto:")) return;
    let abs: URL;
    try {
      abs = new URL(href, base);
    } catch {
      return;
    }
    if (abs.protocol !== "http:" && abs.protocol !== "https:") return;
    abs.hash = "";
    const key = abs.toString();
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ url: key, text: collapse($(el).text()).slice(0, 120) });
  });

  const $body = cheerio.load(html);
  $body("script, style, noscript, svg, iframe, template").remove();
  const text = collapse($body("body").text()).slice(0, TEXT_CAP);

  return {
    url: pageUrl,
    title: collapse($("title").first().text()) || null,
    description: meta["description"] ?? openGraph["og:description"] ?? null,
    canonical: $('link[rel="canonical"]').attr("href")
      ? new URL($('link[rel="canonical"]').attr("href")!, base).toString()
      : null,
    lang: $("html").attr("lang") ?? null,
    jsonLd,
    openGraph,
    meta,
    headings: headings.slice(0, 60),
    breadcrumbs: breadcrumbs.slice(0, 10),
    links: links.slice(0, 400),
    text,
  };
}

/** Finds the JSON-LD node describing the product, if the site published one. */
export function findProductNode(jsonLd: Record<string, unknown>[]): Record<string, unknown> | null {
  const isType = (node: Record<string, unknown>, wanted: string[]) => {
    const t = node["@type"];
    const types = Array.isArray(t) ? t.map(String) : [String(t)];
    return types.some((x) => wanted.includes(x));
  };
  return (
    jsonLd.find((n) => isType(n, ["Product", "ProductGroup", "IndividualProduct", "Vehicle", "SoftwareApplication"])) ??
    null
  );
}
