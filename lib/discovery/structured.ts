/**
 * Facts the page states about itself.
 *
 * Everything produced here is `structured_data` or `metadata` — the site
 * published it in a machine-readable form, so we are quoting, not inferring.
 * These are the highest-trust facts in the record and they are extracted
 * before the model ever sees the page.
 */

import { randomUUID } from "node:crypto";
import type { Confidence, Fact, FactGroup, Method } from "../types";
import { findProductNode, type ParsedPage } from "./html";

function newFact(input: {
  group: FactGroup;
  label: string;
  value: string;
  method: Method;
  confidence: Confidence;
  sourceUrl: string;
  evidence?: string | null;
}): Fact {
  return {
    id: randomUUID(),
    group: input.group,
    label: input.label,
    value: input.value.slice(0, 2000),
    method: input.method,
    confidence: input.confidence,
    sourceUrl: input.sourceUrl,
    evidence: input.evidence ? input.evidence.slice(0, 600) : null,
    verificationStatus: "unverified",
    correctedValue: null,
    reviewerNote: null,
    reviewedAt: null,
  };
}

/** schema.org values arrive as strings, numbers, arrays or nested nodes. */
function asText(value: unknown, key = "name"): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const parts = value.map((v) => asText(v, key)).filter(Boolean) as string[];
    return parts.length ? parts.join(", ") : null;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return asText(obj[key] ?? obj["@id"] ?? obj["value"] ?? null, key);
  }
  return null;
}

function firstOffer(product: Record<string, unknown>): Record<string, unknown> | null {
  const offers = product.offers;
  if (!offers) return null;
  if (Array.isArray(offers)) return (offers[0] as Record<string, unknown>) ?? null;
  if (typeof offers === "object") return offers as Record<string, unknown>;
  return null;
}

function tidyAvailability(value: string): string {
  return value.replace(/^https?:\/\/schema\.org\//i, "").replace(/([a-z])([A-Z])/g, "$1 $2");
}

/**
 * Extracts every fact the product page publishes in machine-readable form.
 * Returns facts plus the product name/brand, which the caller uses to label
 * the record.
 */
export function extractStructuredFacts(page: ParsedPage): {
  facts: Fact[];
  productName: string | null;
  brand: string | null;
} {
  const facts: Fact[] = [];
  const src = page.url;
  const product = findProductNode(page.jsonLd);
  const og = page.openGraph;

  const add = (
    group: FactGroup,
    label: string,
    value: string | null,
    method: Method,
    confidence: Confidence,
    evidence?: string | null,
  ) => {
    if (!value) return;
    const clean = value.replace(/\s+/g, " ").trim();
    if (!clean) return;
    // Do not record the same label twice — the first (highest-trust) source wins.
    if (facts.some((f) => f.label === label && f.group === group)) return;
    facts.push({ ...newFact({ group, label, value: clean, method, confidence, sourceUrl: src, evidence }) });
  };

  // ---- Identity -----------------------------------------------------------
  const nameFromLd = product ? asText(product.name) : null;
  const productName = nameFromLd ?? og["og:title"] ?? page.title ?? null;
  add("identity", "Product name", nameFromLd, "structured_data", "high", "schema.org Product.name");
  if (!nameFromLd) {
    add("identity", "Product name", og["og:title"] ?? page.title, "metadata", "medium", "og:title / <title>");
  }

  const brandFromLd = product ? asText(product.brand) : null;
  const brand = brandFromLd ?? og["og:site_name"] ?? null;
  add("identity", "Brand", brandFromLd, "structured_data", "high", "schema.org Product.brand");
  if (!brandFromLd) add("identity", "Brand", og["og:site_name"], "metadata", "low", "og:site_name");

  if (product) {
    add("identity", "SKU", asText(product.sku), "structured_data", "high", "schema.org Product.sku");
    add("identity", "MPN", asText(product.mpn), "structured_data", "high", "schema.org Product.mpn");
    for (const key of ["gtin", "gtin8", "gtin12", "gtin13", "gtin14"]) {
      add("identity", "GTIN", asText(product[key]), "structured_data", "high", `schema.org Product.${key}`);
    }
    add("identity", "Model", asText(product.model), "structured_data", "high", "schema.org Product.model");
  }
  add(
    "identity",
    "Product description",
    (product ? asText(product.description) : null) ?? page.description,
    product && asText(product.description) ? "structured_data" : "metadata",
    "high",
    product && asText(product.description) ? "schema.org Product.description" : "meta description",
  );
  add("identity", "Canonical product URL", page.canonical ?? page.url, "metadata", "high", "rel=canonical");
  add("identity", "Primary image", (product ? asText(product.image, "url") : null) ?? og["og:image"], "structured_data", "medium", "Product.image / og:image");

  // ---- Pricing ------------------------------------------------------------
  const offer = product ? firstOffer(product) : null;
  if (offer) {
    const price = asText(offer.price) ?? asText(offer.lowPrice);
    const currency = asText(offer.priceCurrency);
    if (price) {
      add(
        "pricing",
        "List price",
        currency ? `${price} ${currency}` : price,
        "structured_data",
        "high",
        `schema.org Offer.price = ${price}${currency ? ` ${currency}` : ""}`,
      );
    }
    const low = asText(offer.lowPrice);
    const high = asText(offer.highPrice);
    if (low && high) {
      add("pricing", "Price range", `${low}–${high}${currency ? ` ${currency}` : ""}`, "structured_data", "high", "schema.org AggregateOffer");
    }
    add("pricing", "Price valid until", asText(offer.priceValidUntil), "structured_data", "high", "schema.org Offer.priceValidUntil");
    const spec = offer.priceSpecification as Record<string, unknown> | undefined;
    if (spec) {
      add("pricing", "Billing period", asText(spec.billingDuration) ?? asText(spec.billingIncrement), "structured_data", "medium", "schema.org priceSpecification");
      add("pricing", "Price includes VAT", asText(spec.valueAddedTaxIncluded), "structured_data", "high", "schema.org valueAddedTaxIncluded");
    }
    add("pricing", "Seller", asText(offer.seller), "structured_data", "medium", "schema.org Offer.seller");

    // ---- Availability -----------------------------------------------------
    const availability = asText(offer.availability);
    add("availability", "Stock status", availability ? tidyAvailability(availability) : null, "structured_data", "high", `schema.org Offer.availability = ${availability}`);
    add("availability", "Item condition", asText(offer.itemCondition)?.replace(/^https?:\/\/schema\.org\//i, "") ?? null, "structured_data", "high", "schema.org Offer.itemCondition");
    add("availability", "Ships to", asText(offer.eligibleRegion) ?? asText(offer.areaServed), "structured_data", "medium", "schema.org eligibleRegion / areaServed");
    const shipping = offer.shippingDetails as Record<string, unknown> | undefined;
    if (shipping) {
      add("availability", "Delivery terms", asText(shipping.shippingRate, "value") ?? asText(shipping.name), "structured_data", "medium", "schema.org OfferShippingDetails");
    }
  }

  // OpenGraph product tags are a second-best pricing source.
  if (og["product:price:amount"]) {
    add(
      "pricing",
      "List price",
      `${og["product:price:amount"]}${og["product:price:currency"] ? ` ${og["product:price:currency"]}` : ""}`,
      "metadata",
      "medium",
      "og product:price:amount",
    );
  }
  if (og["product:availability"]) {
    add("availability", "Stock status", og["product:availability"], "metadata", "medium", "og product:availability");
  }

  // ---- Taxonomy -----------------------------------------------------------
  if (page.breadcrumbs.length > 0) {
    add("taxonomy", "Site breadcrumb path", page.breadcrumbs.join(" › "), "structured_data", "high", "BreadcrumbList");
  }
  if (product) {
    add("taxonomy", "Declared category", asText(product.category), "structured_data", "high", "schema.org Product.category");
  }

  // ---- Attributes ---------------------------------------------------------
  if (product) {
    for (const key of ["color", "size", "material", "pattern", "weight", "height", "width", "depth"]) {
      const value = asText(product[key], "value");
      add("attributes", key.charAt(0).toUpperCase() + key.slice(1), value, "structured_data", "high", `schema.org Product.${key}`);
    }
    const extra = product.additionalProperty;
    if (Array.isArray(extra)) {
      for (const prop of (extra as Record<string, unknown>[]).slice(0, 20)) {
        const label = asText(prop.name);
        const value = asText(prop.value, "value");
        if (label && value) {
          add("attributes", label, value, "structured_data", "high", "schema.org additionalProperty");
        }
      }
    }
    const rating = product.aggregateRating as Record<string, unknown> | undefined;
    if (rating) {
      const value = asText(rating.ratingValue);
      const count = asText(rating.reviewCount) ?? asText(rating.ratingCount);
      if (value) {
        add("attributes", "Customer rating", `${value}${count ? ` from ${count} reviews` : ""}`, "structured_data", "high", "schema.org aggregateRating");
      }
    }
  }

  // ---- Range --------------------------------------------------------------
  if (product) {
    const variants = product.hasVariant;
    if (Array.isArray(variants) && variants.length > 0) {
      const names = (variants as Record<string, unknown>[])
        .map((v) => asText(v.name) ?? asText(v.sku))
        .filter(Boolean)
        .slice(0, 25);
      if (names.length) {
        add("range", "Declared variants", names.join(", "), "structured_data", "high", `schema.org hasVariant (${variants.length} entries)`);
      }
    }
    add("range", "Part of product group", asText(product.isVariantOf), "structured_data", "high", "schema.org isVariantOf");
    const offers = product.offers;
    if (Array.isArray(offers) && offers.length > 1) {
      add("range", "Purchasable options", `${offers.length} distinct offers listed`, "structured_data", "high", "schema.org offers[]");
    }
  }

  return { facts, productName, brand };
}
