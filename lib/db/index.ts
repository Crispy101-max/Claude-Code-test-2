import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Competitor, Fact, ProductRecord, SitePage, VerificationStatus } from "../types";

const SCHEMA = fs.readFileSync(path.join(process.cwd(), "lib", "db", "schema.sql"), "utf8");

// Next's dev server re-evaluates modules on change; without this the process
// would accumulate open handles to the same file.
const globalForDb = globalThis as unknown as { janusDb?: Database.Database };

export function db(): Database.Database {
  if (globalForDb.janusDb) return globalForDb.janusDb;

  const file = process.env.JANUS_DB || path.join(process.cwd(), "data", "janus.db");
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const conn = new Database(file);
  conn.pragma("foreign_keys = ON");
  conn.exec(SCHEMA);
  globalForDb.janusDb = conn;
  return conn;
}

const now = () => new Date().toISOString();

export function createRun(inputUrl: string, extractorVersion: string): string {
  const id = randomUUID();
  db()
    .prepare(
      `INSERT INTO discovery_runs (id, input_url, status, extractor_version, started_at)
       VALUES (?, ?, 'running', ?, ?)`,
    )
    .run(id, inputUrl, extractorVersion, now());
  return id;
}

export function finishRun(
  runId: string,
  patch: { status: "complete" | "failed"; error?: string | null; finalUrl?: string; host?: string; modelUsed?: string | null },
): void {
  db()
    .prepare(
      `UPDATE discovery_runs
          SET status = ?, error = ?, final_url = COALESCE(?, final_url),
              host = COALESCE(?, host), model_used = COALESCE(?, model_used), finished_at = ?
        WHERE id = ?`,
    )
    .run(patch.status, patch.error ?? null, patch.finalUrl ?? null, patch.host ?? null, patch.modelUsed ?? null, now(), runId);
}

/** Writes a fetched page to the append-only evidence table. */
export function recordPage(input: {
  runId: string;
  url: string;
  finalUrl: string;
  role: string;
  statusCode: number | null;
  contentType: string | null;
  bytes: number;
  title: string | null;
  rawHtml: string;
}): void {
  db()
    .prepare(
      `INSERT INTO fetched_pages (id, run_id, url, final_url, role, status_code, content_type, bytes, title, raw_html, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      input.runId,
      input.url,
      input.finalUrl,
      input.role,
      input.statusCode,
      input.contentType,
      input.bytes,
      input.title,
      input.rawHtml,
      now(),
    );
}

export function saveRecord(record: Omit<ProductRecord, "createdAt"> & { runId: string }): string {
  const conn = db();
  const createdAt = now();

  const write = conn.transaction(() => {
    conn
      .prepare(
        `INSERT INTO product_records
           (id, run_id, input_url, final_url, host, product_name, brand, category, summary, gaps, model_used, extractor_version, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.runId,
        record.inputUrl,
        record.finalUrl,
        record.host,
        record.productName,
        record.brand,
        record.category,
        record.summary,
        JSON.stringify(record.gaps),
        record.modelUsed,
        record.extractorVersion,
        createdAt,
      );

    const insertFact = conn.prepare(
      `INSERT INTO facts (id, record_id, fact_group, label, value, method, confidence, source_url, evidence, verification_status, corrected_value, reviewer_note, reviewed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const f of record.facts) {
      insertFact.run(
        f.id, record.id, f.group, f.label, f.value, f.method, f.confidence,
        f.sourceUrl, f.evidence, f.verificationStatus, f.correctedValue, f.reviewerNote, f.reviewedAt, createdAt,
      );
    }

    const insertCompetitor = conn.prepare(
      `INSERT INTO competitors (id, record_id, name, domain, rationale, confidence, method, source_url, evidence, verification_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const c of record.competitors) {
      insertCompetitor.run(
        c.id, record.id, c.name, c.domain, c.rationale, c.confidence, c.method,
        c.sourceUrl, c.evidence, c.verificationStatus, createdAt,
      );
    }

    const insertPage = conn.prepare(
      `INSERT INTO site_pages (id, record_id, url, role, title, discovered_via, fetched, status_code)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const p of record.pages) {
      insertPage.run(randomUUID(), record.id, p.url, p.role, p.title, p.discoveredVia, p.fetched ? 1 : 0, p.statusCode);
    }
  });

  write();
  return record.id;
}

export interface RecordSummary {
  id: string;
  productName: string | null;
  brand: string | null;
  category: string | null;
  host: string;
  finalUrl: string;
  createdAt: string;
  factCount: number;
  verifiedCount: number;
}

export function listRecords(limit = 50): RecordSummary[] {
  return db()
    .prepare(
      `SELECT r.id, r.product_name AS productName, r.brand, r.category, r.host, r.final_url AS finalUrl,
              r.created_at AS createdAt,
              (SELECT COUNT(*) FROM facts f WHERE f.record_id = r.id) AS factCount,
              (SELECT COUNT(*) FROM facts f WHERE f.record_id = r.id AND f.verification_status = 'verified') AS verifiedCount
         FROM product_records r
        ORDER BY r.created_at DESC
        LIMIT ?`,
    )
    .all(limit) as RecordSummary[];
}

interface FactRow {
  id: string; fact_group: string; label: string; value: string; method: string; confidence: string;
  source_url: string | null; evidence: string | null; verification_status: string;
  corrected_value: string | null; reviewer_note: string | null; reviewed_at: string | null;
}

export function getRecord(id: string): ProductRecord | null {
  const conn = db();
  const row = conn.prepare(`SELECT * FROM product_records WHERE id = ?`).get(id) as
    | Record<string, string | null>
    | undefined;
  if (!row) return null;

  const facts = (conn.prepare(`SELECT * FROM facts WHERE record_id = ? ORDER BY rowid`).all(id) as FactRow[]).map(
    (f): Fact => ({
      id: f.id,
      group: f.fact_group as Fact["group"],
      label: f.label,
      value: f.value,
      method: f.method as Fact["method"],
      confidence: f.confidence as Fact["confidence"],
      sourceUrl: f.source_url,
      evidence: f.evidence,
      verificationStatus: f.verification_status as VerificationStatus,
      correctedValue: f.corrected_value,
      reviewerNote: f.reviewer_note,
      reviewedAt: f.reviewed_at,
    }),
  );

  const competitors = (
    conn.prepare(`SELECT * FROM competitors WHERE record_id = ? ORDER BY rowid`).all(id) as Record<string, string | null>[]
  ).map(
    (c): Competitor => ({
      id: c.id as string,
      name: c.name as string,
      domain: c.domain,
      rationale: (c.rationale ?? "") as string,
      confidence: c.confidence as Competitor["confidence"],
      method: c.method as Competitor["method"],
      sourceUrl: c.source_url,
      evidence: c.evidence,
      verificationStatus: c.verification_status as VerificationStatus,
    }),
  );

  const pages = (
    conn.prepare(`SELECT * FROM site_pages WHERE record_id = ? ORDER BY rowid`).all(id) as Record<string, unknown>[]
  ).map(
    (p): SitePage => ({
      url: p.url as string,
      role: p.role as SitePage["role"],
      title: (p.title as string | null) ?? null,
      discoveredVia: p.discovered_via as string,
      fetched: Boolean(p.fetched),
      statusCode: (p.status_code as number | null) ?? null,
    }),
  );

  return {
    id: row.id as string,
    inputUrl: row.input_url as string,
    finalUrl: row.final_url as string,
    host: row.host as string,
    productName: row.product_name,
    brand: row.brand,
    category: row.category,
    summary: row.summary,
    modelUsed: row.model_used,
    extractorVersion: row.extractor_version as string,
    createdAt: row.created_at as string,
    facts,
    competitors,
    pages,
    gaps: JSON.parse((row.gaps as string) ?? "[]"),
  };
}

/**
 * Records a human review decision. The original extracted value is untouched —
 * the trigger in schema.sql enforces that even if this function is wrong.
 */
export function reviewFact(
  factId: string,
  patch: { status: VerificationStatus; correctedValue?: string | null; note?: string | null },
): boolean {
  const result = db()
    .prepare(
      `UPDATE facts
          SET verification_status = ?, corrected_value = ?, reviewer_note = ?, reviewed_at = ?
        WHERE id = ?`,
    )
    .run(patch.status, patch.correctedValue ?? null, patch.note ?? null, now(), factId);
  return result.changes > 0;
}
