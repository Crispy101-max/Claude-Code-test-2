import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

import { createRun, db, getRecord, listRecords, recordPage, reviewFact, saveRecord } from "../lib/db";
import { EXTRACTOR_VERSION, type Fact } from "../lib/types";

// Each run gets its own database file. Production data is never a test
// fixture. Setting this before the first db() call is enough — the connection
// is opened lazily, not at import time.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "janus-test-"));
process.env.JANUS_DB = path.join(tmp, "test.db");

function seed() {
  const runId = createRun("https://northwind.example/products/x", EXTRACTOR_VERSION);
  const recordId = randomUUID();
  const factId = randomUUID();

  const fact: Fact = {
    id: factId,
    group: "pricing",
    label: "List price",
    value: "289.00 GBP",
    method: "structured_data",
    confidence: "high",
    sourceUrl: "https://northwind.example/products/x",
    evidence: "schema.org Offer.price",
    verificationStatus: "unverified",
    correctedValue: null,
    reviewerNote: null,
    reviewedAt: null,
  };

  recordPage({
    runId,
    url: "https://northwind.example/products/x",
    finalUrl: "https://northwind.example/products/x",
    role: "product",
    statusCode: 200,
    contentType: "text/html",
    bytes: 1234,
    title: "X",
    rawHtml: "<html><body>original evidence</body></html>",
  });

  saveRecord({
    id: recordId,
    runId,
    inputUrl: "https://northwind.example/products/x",
    finalUrl: "https://northwind.example/products/x",
    host: "northwind.example",
    productName: "Ridgeline 400",
    brand: "Northwind",
    category: "Down jackets",
    summary: "A down jacket.",
    modelUsed: null,
    extractorVersion: EXTRACTOR_VERSION,
    facts: [fact],
    competitors: [
      {
        id: randomUUID(),
        name: "Rab",
        domain: "rab.equipment",
        rationale: "Competes in technical down insulation.",
        confidence: "medium",
        method: "model_inference",
        sourceUrl: null,
        evidence: null,
        verificationStatus: "unverified",
      },
    ],
    pages: [
      {
        url: "https://northwind.example/pages/returns",
        role: "returns",
        title: "Returns",
        discoveredVia: "linked from the product page",
        fetched: true,
        statusCode: 200,
      },
    ],
    gaps: ["Leadership is not named on any page read."],
    createdAt: "",
  } as never);

  return { runId, recordId, factId };
}

test("a record round-trips through the store intact", () => {
  const { recordId } = seed();
  const record = getRecord(recordId);

  assert.ok(record);
  assert.equal(record.productName, "Ridgeline 400");
  assert.equal(record.facts.length, 1);
  assert.equal(record.facts[0].value, "289.00 GBP");
  assert.equal(record.facts[0].method, "structured_data");
  assert.equal(record.competitors[0].name, "Rab");
  assert.equal(record.competitors[0].sourceUrl, null);
  assert.equal(record.pages[0].role, "returns");
  assert.deepEqual(record.gaps, ["Leadership is not named on any page read."]);
});

test("raw evidence cannot be updated, whatever opens the database", () => {
  seed();
  assert.throws(
    () => db().prepare(`UPDATE fetched_pages SET raw_html = 'tampered'`).run(),
    /append-only/,
    "an UPDATE on fetched_pages must be refused by the database itself",
  );
});

test("raw evidence cannot be deleted", () => {
  seed();
  assert.throws(() => db().prepare(`DELETE FROM fetched_pages`).run(), /append-only/);
});

test("a human correction is stored beside the original, never over it", () => {
  const { recordId, factId } = seed();

  assert.equal(reviewFact(factId, { status: "corrected", correctedValue: "£279 on promotion", note: "Checked by phone." }), true);

  const fact = getRecord(recordId)!.facts[0];
  assert.equal(fact.value, "289.00 GBP", "the machine output must survive the correction");
  assert.equal(fact.correctedValue, "£279 on promotion");
  assert.equal(fact.verificationStatus, "corrected");
  assert.equal(fact.reviewerNote, "Checked by phone.");
  assert.ok(fact.reviewedAt);
});

test("the extracted value is immutable at the database level", () => {
  const { factId } = seed();
  assert.throws(
    () => db().prepare(`UPDATE facts SET value = 'rewritten' WHERE id = ?`).run(factId),
    /immutable/,
    "overwriting a fact's original value must be refused",
  );
});

test("reviewing a fact that does not exist reports failure rather than pretending", () => {
  assert.equal(reviewFact(randomUUID(), { status: "verified" }), false);
});

test("records list newest first with review counts", () => {
  const before = listRecords().length;
  seed();
  const records = listRecords();
  assert.equal(records.length, before + 1);
  assert.equal(records[0].factCount, 1);
  assert.equal(records[0].verifiedCount, 0);
});

test.after(() => {
  try {
    db().close();
  } catch {
    /* already closed */
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});
