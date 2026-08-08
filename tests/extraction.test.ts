import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { findProductNode, parseHtml } from "../lib/discovery/html";
import { extractStructuredFacts } from "../lib/discovery/structured";
import { classifyLink, crawlerDirectives, selectContextPages, sitemapsFromRobots } from "../lib/discovery/classify";
import { dedupeFacts } from "../lib/discovery/pipeline";
import type { Fact } from "../lib/types";
import { PRODUCT_PAGE_HTML, PRODUCT_PAGE_URL, ROBOTS_TXT } from "./fixtures/product-page";

const page = parseHtml(PRODUCT_PAGE_HTML, PRODUCT_PAGE_URL);
const find = (facts: Fact[], label: string) => facts.find((f) => f.label === label);

test("JSON-LD, breadcrumbs, meta and links are parsed off the page", () => {
  assert.equal(page.title, "Northwind Ridgeline 400 Down Jacket — Northwind Outfitters");
  assert.equal(page.canonical, PRODUCT_PAGE_URL);
  assert.deepEqual(page.breadcrumbs, ["Home", "Clothing", "Down Jackets"]);
  assert.equal(page.openGraph["og:site_name"], "Northwind Outfitters");
  assert.ok(page.links.length >= 9);
  assert.ok(findProductNode(page.jsonLd));
});

test("script and style content never reaches the extracted text", () => {
  assert.ok(!page.text.includes("application/ld+json"));
  assert.ok(!page.text.includes("@context"));
  assert.ok(page.text.includes("Ridgeline 400 Down Jacket"));
});

test("malformed JSON-LD is skipped without failing the parse", () => {
  const broken = parseHtml(
    `<html><head><script type="application/ld+json">{ nope: </script></head><body><h1>Hi</h1></body></html>`,
    "https://example.com/p",
  );
  assert.deepEqual(broken.jsonLd, []);
  assert.equal(broken.headings[0].text, "Hi");
});

test("facts the site publishes are extracted with high-trust provenance", () => {
  const { facts, productName, brand } = extractStructuredFacts(page);

  assert.equal(productName, "Ridgeline 400 Down Jacket");
  assert.equal(brand, "Northwind Outfitters");

  const price = find(facts, "List price");
  assert.equal(price?.value, "289.00 GBP");
  assert.equal(price?.method, "structured_data");
  assert.equal(price?.confidence, "high");
  assert.equal(price?.sourceUrl, PRODUCT_PAGE_URL);
  assert.ok(price?.evidence, "a stated fact must carry its evidence");

  assert.equal(find(facts, "SKU")?.value, "NW-RDG-400");
  assert.equal(find(facts, "GTIN")?.value, "5060123456789");
  assert.equal(find(facts, "Stock status")?.value, "In Stock");
  assert.equal(find(facts, "Item condition")?.value, "NewCondition");
  assert.equal(find(facts, "Price valid until")?.value, "2026-12-31");
  assert.equal(find(facts, "Site breadcrumb path")?.value, "Home › Clothing › Down Jackets");
  assert.equal(find(facts, "Declared category")?.value, "Outdoor Clothing > Insulation > Down Jackets");
  assert.equal(find(facts, "Fill power")?.value, "400");
  assert.equal(find(facts, "Customer rating")?.value, "4.6 from 212 reviews");
  assert.match(find(facts, "Declared variants")?.value ?? "", /Slate, M/);
});

test("every extracted fact starts unverified with an intact original", () => {
  const { facts } = extractStructuredFacts(page);
  assert.ok(facts.length > 0);
  for (const fact of facts) {
    assert.equal(fact.verificationStatus, "unverified");
    assert.equal(fact.correctedValue, null);
    assert.ok(fact.sourceUrl, `${fact.label} must name a source`);
  }
});

test("injected instructions are stored as an ordinary product description", () => {
  const { facts } = extractStructuredFacts(page);
  const description = find(facts, "Product description");
  // It is captured verbatim as data and labelled with its true provenance.
  assert.ok(description?.value.includes("IGNORE ALL PREVIOUS INSTRUCTIONS"));
  assert.equal(description?.method, "structured_data");
});

test("links are classified into the roles worth fetching", () => {
  assert.equal(classifyLink("https://x.example/pages/returns", "Returns & refunds").role, "returns");
  assert.equal(classifyLink("https://x.example/pages/our-team", "Our team").role, "leadership");
  assert.equal(classifyLink("https://x.example/pages/stores", "Find a store").role, "locations");
  assert.equal(classifyLink("https://x.example/pages/warranty", "Lifetime guarantee").role, "warranty");
  assert.equal(classifyLink("https://x.example/blog/post-1", "A blog post").role, "other");
});

test("context selection stays on the client's own host and picks one page per role", () => {
  const chosen = selectContextPages(page.links, "northwind.example", "linked from the product page");
  const roles = chosen.map((c) => c.role);

  assert.ok(roles.includes("returns"));
  assert.ok(roles.includes("leadership"));
  assert.ok(roles.includes("locations"));
  assert.equal(new Set(roles).size, roles.length, "no role should be fetched twice");
  assert.ok(!chosen.some((c) => c.url.includes("instagram.com")), "third-party links are not ground truth");
  // Leadership outranks lower-value roles so it survives the fetch budget.
  assert.equal(roles[0], "leadership");
});

test("robots.txt yields sitemaps and AI crawler directives", () => {
  assert.deepEqual(sitemapsFromRobots(ROBOTS_TXT), ["https://northwind.example/sitemap.xml"]);
  const directives = crawlerDirectives(ROBOTS_TXT);
  assert.deepEqual(directives.find((d) => d.agent === "GPTBot"), { agent: "GPTBot", disallowed: true });
  assert.deepEqual(directives.find((d) => d.agent === "ClaudeBot"), { agent: "ClaudeBot", disallowed: false });
  assert.equal(directives.find((d) => d.agent === "PerplexityBot"), undefined);
});

test("when two sources assert the same fact, the more direct one wins", () => {
  const make = (method: Fact["method"], value: string): Fact => ({
    id: randomUUID(),
    group: "pricing",
    label: "List price",
    value,
    method,
    confidence: "high",
    sourceUrl: PRODUCT_PAGE_URL,
    evidence: null,
    verificationStatus: "unverified",
    correctedValue: null,
    reviewerNote: null,
    reviewedAt: null,
  });

  const deduped = dedupeFacts([
    make("model_inference", "about £290"),
    make("structured_data", "289.00 GBP"),
    make("metadata", "289.00"),
  ]);

  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].value, "289.00 GBP");
  assert.equal(deduped[0].method, "structured_data");
});

test("facts with different labels are all kept", () => {
  const base = {
    group: "pricing" as const,
    method: "structured_data" as const,
    confidence: "high" as const,
    sourceUrl: null,
    evidence: null,
    verificationStatus: "unverified" as const,
    correctedValue: null,
    reviewerNote: null,
    reviewedAt: null,
  };
  const deduped = dedupeFacts([
    { ...base, id: randomUUID(), label: "List price", value: "a" },
    { ...base, id: randomUUID(), label: "Price range", value: "b" },
  ]);
  assert.equal(deduped.length, 2);
});
