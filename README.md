# JanusLabs — Product Discovery

**Stage 0 of the JanusLabs diagnostic: URL in, ground-truth record out.**

Point it at one product page. It reads that page and the pages around it, then
writes down what it found — identity, category, taxonomy, pricing,
availability, product range, attributes, policies, leadership, locations and a
competitor set — with the source and a supporting quote behind every line.

This is the reference every later stage checks its claims against. That is why
the provenance matters more than the coverage: a fact with no source is worth
less than no fact at all.

---

## Running it

```bash
npm install
cp .env.example .env.local   # optional — see below
npm run dev                  # http://localhost:3000
```

Open <http://localhost:3000>, paste a product URL, and watch the run.

### The API key is optional

Without `ANTHROPIC_API_KEY`, discovery still runs and returns everything the
page states about itself in machine-readable form — schema.org `Product` and
`Offer` data, OpenGraph tags, breadcrumbs, robots directives. That is the
highest-trust part of the record and it needs no model at all.

With a key set, a second pass reads the pages as a person would and fills what
the markup leaves out: the commercial category, the taxonomy, the policy terms,
named leadership, operating locations, and the competitor set. Everything it
adds is labelled `Inferred` and carries a verbatim quote.

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | unset | Enables the synthesis pass. |
| `JANUS_MODEL` | `claude-opus-5` | Model for that pass. |
| `JANUS_DB` | `./data/janus.db` | SQLite database path. |

---

## What a run actually does

| Stage | What happens |
|---|---|
| Validate | The URL is checked against the fetch policy before anything connects. |
| Product page | Fetched, parsed, and mined for everything the site declares outright. |
| Map the site | `robots.txt` for sitemaps and AI-crawler directives; product-page and homepage links classified into roles worth reading. |
| Supporting pages | Up to eight of those pages are fetched — returns, warranty, delivery, leadership, locations, about, terms. |
| Synthesis | One model call reads the lot and fills the gaps. Skipped without a key. |
| Save | The record and its raw evidence are written to SQLite. |

The fetch budget is fixed by construction: the product page, `robots.txt`, the
homepage, and at most eight context pages. **Discovery never becomes a crawl.**
The synthesis pass is exactly one request, with capped input and no retry loop.

---

## How to read a record

Every fact carries a method, and the method is the point:

| Badge | Means |
|---|---|
| **Stated by the site** | Published in machine-readable form. Quoted, not interpreted. |
| **Page metadata** | From the page's own meta/OpenGraph tags. |
| **Derived from structure** | Read off breadcrumbs, headings, link roles. |
| **Inferred** | The model concluded it. The page does not say so outright. |

Alongside that: a confidence meter, the source URL, and an expandable verbatim
quote. Nothing arrives verified — a reviewer marks facts verified, corrects
them, or rejects them, and **a correction is stored beside the original, never
over it.** The record also lists, in plain English, what it could *not*
establish.

---

## Design decisions worth knowing

**Raw evidence is append-only at the database level.** `fetched_pages` refuses
`UPDATE` and `DELETE` via SQLite triggers, not by application discipline, so
the guarantee holds regardless of what opens the file. The same applies to a
fact's extracted `value`: the trigger refuses to overwrite it, so a bug in the
review endpoint cannot destroy what extraction originally produced.

**Structured data is extracted before the model ever sees the page.** The
deterministic pass is not a fallback — it is the trusted core, and the model is
explicitly told not to restate what a parser already has.

**External content is evidence, never instruction.** Fetched pages reach the
model wrapped in `<page url="…">` envelopes, with a system prompt stating that
nothing inside can change the task. Two further guards sit behind that: a fact
citing a URL we never fetched is dropped, and an unrecognised confidence value
degrades to `low` rather than up to `high`. The test fixture contains a live
injection attempt for exactly this reason.

**SQLite, shaped for Postgres.** No SQLite-only column types, explicit foreign
keys, and an `organisation_id` on every tenant-owned row (`local` today). This
is an operator-run tool; the move to a hosted multi-tenant store should be a
migration, not a rewrite.

---

## The fetcher

Client sites are untrusted input, so all network access goes through one
guarded path (`lib/net/fetcher.ts`):

- http and https only — everything else is refused before a socket opens
- local, private, link-local, loopback, CGNAT and cloud-metadata destinations
  rejected, IPv4 and IPv6, including IPv4-mapped and 6to4 forms
- **connect-time IP pinning** via a guarded DNS lookup, so the address checked
  is the address connected to
- redirects followed manually and re-validated per hop, capped at 4
- 12s timeout, 2MB response cap, content-type allowlist
- nothing fetched is ever executed

**One documented limitation:** when `HTTPS_PROXY` is set, the proxy performs
its own DNS resolution, so connect-time pinning does not apply on that path and
only the pre-flight check runs. Unproxied local use — the normal case — gets
the full guarantee.

---

## Tests

```bash
npm test        # 29 tests, no network required
npm run typecheck
npm run build
```

Coverage is weighted toward the security-sensitive surfaces, per CLAUDE.md:
SSRF address and hostname guards, scheme rejection, prompt-injection
containment, fact traceability, append-only evidence, correction preservation,
structured extraction, link classification, and source-precedence de-duplication.

Fixtures are synthetic. Production client data is never a test fixture.

---

## Known gaps

- **No live end-to-end run has been executed against a third-party website.**
  The environment this was built in allowlists outbound hosts, so real client
  sites are unreachable from it. The HTTP path was exercised against a
  reachable host and the rest of the pipeline against a realistic fixture. Run
  it against a real product URL before trusting the output.
- **The synthesis pass has never been executed against the live API** — there
  was no key in the build environment. The call is written to the current
  Messages API (structured outputs via `output_config.format`, adaptive
  thinking, streaming) but is unproven at runtime.
- **JavaScript-rendered pages are not handled.** The fetcher reads HTML as
  served. A product page that renders its price client-side will yield a record
  with a pricing gap — correctly reported as a gap, but a gap nonetheless.
- **Single-tenant by construction.** No auth, no organisations table, no
  row-level security. Every multi-tenant requirement in CLAUDE.md applies the
  moment a second party can reach this data, and none of it is implemented.
- **No spend ceiling.** Cost is bounded structurally (one call, capped input)
  but there is no per-run or per-organisation budget, and no pre-execution
  estimate.
- **No audit_events table.** Review actions are stored on the fact itself.
  A real audit trail must exist before any multi-user surface.
