# JanusLabs

---

## Build status

**Current: stage 2 of 6 complete.** Last updated 2026-08-08.

The shipping artefact today is `janus`, a Python CLI. It builds the question
panels; it does not yet run them.

| Stage | Scope | Status |
|---|---|---|
| 1 | Project skeleton, client config format, SQLite schema, file logging, command stubs | **Complete** |
| 2 | Client panel generation from the client's website; fixed global canary panel | **Complete** |
| 3 | Collection — run panels against AI engines, store raw evidence | Not started (`run` prints `not implemented`) |
| 4 | Extraction — mentions and citations from raw responses | Not started (`extract` prints `not implemented`) |
| 5 | Analysis — scoring, competitor comparison, canary gating | Not started (`analyse` prints `not implemented`) |
| 6 | Reporting — the PDF sold to marketing teams | Not started (`report` prints `not implemented`) |

### What works now

- `janus generate --client PATH` — reads the client's homepage and its highest-value
  linked pages, asks Claude for 40–60 natural buying-intent questions tagged
  awareness / comparison / purchase, filters the output, and writes the panel into
  the client YAML for hand editing. `--dry-run` shows what would be sent without
  calling the API.
- `janus validate --client PATH` — schema validation plus the brand-leak check.
- `janus canary init | show | verify | load` — the fixed 15-question control panel.
- `janus db init | status | register` — SQLite lifecycle.
- `janus run | extract | analyse | report` — stubs; each prints `not implemented`.

### Decisions made in stages 1–2

- **Four independent modules.** `collection`, `extraction`, `analysis` and
  `reporting` never import one another; they communicate only through the SQLite
  store, so each can run as its own process on its own schedule. A test enforces
  the no-cross-import rule.
- **Raw evidence is write-once at the database level.** `raw_responses` update and
  delete are refused by SQLite triggers, not by application discipline, so the
  guarantee holds regardless of what opens the file. Legal deletion is deliberately
  not implemented as a command (see "Raw evidence is preserved" below).
- **Client brand names are banned from generated questions, and the ban is
  enforced by an independent filter** rather than by trusting the model to follow
  the instruction. `janus validate` re-runs the same check over hand edits.
- **The canary panel has no `--force`.** `canary init` refuses to overwrite an
  existing file; the file carries a checksum and `canary verify` detects drift.
  Replacing a control set is a reviewed manual operation, not a CLI flag.
- **The client-site fetcher is treated as an SSRF surface** — scheme allowlist,
  non-public address rejection, per-hop redirect re-validation, redirect/size/time
  caps, and content-type validation. Fetched page content is passed to the model as
  delimited untrusted data.

### Known gaps and limitations

- **No live end-to-end verification of `generate`.** The generation flow is covered
  by tests that fake the SDK boundary, and the fetcher's HTTP path by tests that use
  a mock transport. Neither a real Anthropic API call nor a real website fetch has
  been exercised. Run `janus generate --client <real client> --dry-run` and then a
  real generation against a live site before trusting the output.
- **Writing the client config does not preserve YAML comments.** `generate`
  re-serialises the whole file; a `.bak` is written first. Keep durable notes
  outside the config until this is addressed.
- **Cost controls are structural, not enforced.** Generation is bounded by
  construction (one call, plus at most one repair call) and site text is capped, but
  there is no spend ceiling, no per-organisation limit, and no pre-execution cost
  estimate. Those belong with stage 3, where cost actually scales.
- **No audit_events table yet.** Deferred deliberately under "do not create all
  future tables prematurely"; file logging covers the need at this size. It must
  exist before any multi-user surface.
- **Single-tenant by construction.** There is no `organisations` table, no row-level
  security, and no auth — this is an operator-run CLI. Every multi-tenant
  requirement below applies from the moment a client-facing surface is built, and
  none of it is satisfied today.

### Deviation from the technical architecture below

The "Recommended technical architecture" section specifies Next.js, TypeScript and
Supabase. This build is a **Python CLI with a local SQLite store**, at the product
owner's direction. Recorded here rather than left implicit.

The reasons this is coherent rather than a drift: the stage 1–6 deliverable is an
operator-run diagnostic tool, not a client-facing web application; the "build the
narrowest credible version" principle favours the smallest thing that produces a
saleable diagnosis; and the module boundaries are drawn so that collection,
extraction, analysis and reporting communicate only through the datastore, which
keeps a later move to Postgres or a hosted app a migration rather than a rewrite.

What this defers rather than solves: authentication, multi-tenancy, row-level
security, and the client portal. The moment a second party can reach this data, the
multi-tenant security requirements in this document apply in full and none of them
are currently implemented.

---

## Project purpose

JanusLabs is a B2B AI recommendation intelligence platform.

It helps brands understand, improve, and prove their visibility within AI-generated buying journeys across systems such as ChatGPT, Claude, Gemini, Perplexity, and AI search experiences.

The product must answer five commercial questions:

1. Does AI recommend the client when prospective buyers ask commercially relevant questions?
2. Which competitors are recommended instead?
3. Why are those competitors winning?
4. Which changes are realistically capable of improving the client's position?
5. Did the completed work cause a measurable improvement in recommendations and commercial outcomes?

JanusLabs is not primarily a dashboard, keyword tracker, generic SEO platform, or content-generation tool.

The core product is a decision system that:

- maps AI-mediated buying journeys;
- measures recommendation outcomes repeatedly;
- identifies the sources and facts influencing those outcomes;
- distinguishes addressable opportunities from non-addressable noise;
- produces implementation-ready optimisation specifications;
- re-measures outcomes with statistical and model-change controls; and
- connects changes to commercial results where the data permits.

## Core commercial proposition

> JanusLabs identifies where AI assistants recommend a client's competitors, determines which losses can realistically be reversed, specifies what needs to change, and proves whether those changes improved recommendations and commercial outcomes.

## Product principles

All product and engineering decisions must follow these principles.

### 1. Decisions before dashboards

Every client-facing view must help the client make a decision, prioritise an action, identify a risk, or evaluate an outcome.

Do not add charts simply because data exists.

### 2. Diagnosis before optimisation

Do not recommend creating content, changing pages, or pursuing third-party coverage until the system has established:

- the prompt is commercially relevant;
- the client is underperforming;
- the likely entry route is understood;
- the opportunity is realistically winnable; and
- the proposed intervention has a clear measurement plan.

### 3. Winnability gates recommendations

Every optimisation recommendation must be linked to a winnability classification.

Do not produce confident short-term recommendations for prompts that appear predominantly memory-bound or otherwise resistant to a near-term intervention.

### 4. Evidence must be traceable

Every score, alert, classification, and recommendation must be traceable to:

- organisation;
- prompt and prompt version;
- execution run;
- provider and model identifier;
- sample;
- timestamp;
- raw response;
- citation or supporting response span;
- extractor version;
- scoring version; and
- human review or override, where applicable.

### 5. Raw evidence is preserved

Raw provider responses must be append-only in normal application operation.

Derived classifications, corrected values, and human overrides must be stored separately. Never silently overwrite the original evidence.

Legal deletion and retention workflows are exceptions and must be explicit, authorised, logged, and auditable.

### 6. Honest measurement

The system must never imply more certainty than the evidence supports.

Always distinguish:

- observed result from inferred cause;
- API benchmark from consumer-interface observation;
- correlation from attribution;
- model-side change from client-side change;
- direct evidence from heuristic classification;
- statistically stable movement from ordinary response variance.

### 7. Human review remains available

Automated extraction and classification must support:

- confidence values;
- review status;
- reviewer identity;
- reviewer notes;
- original machine output;
- corrected output; and
- review timestamp.

Low-confidence or commercially material findings must be reviewable before client publication.

### 8. Build the narrowest credible version

Do not build the entire long-term platform at once.

Prioritise the smallest workflow that can deliver a credible paid diagnosis. Advanced attribution, geographical infrastructure, crawler intelligence, SKU analysis, public indices, and an external API must not delay the core diagnostic product.

---

# JanusLabs client journey

## Phase A: Diagnose

JanusLabs builds and owns this phase. It should remain high margin and contain the core proprietary intelligence.

## Stage 0: Onboarding and ground truth

### Objective

Understand the client's business with minimal effort from the client and establish an authoritative factual reference for later monitoring.

### Client experience

The client provides a primary website URL.

The system discovers, subject to review:

- site structure;
- company and brand entities;
- product or service taxonomy;
- likely commercial category;
- locations and markets;
- apparent competitors;
- important policies;
- structured data;
- important product or service attributes; and
- relevant evidence pages.

The client then completes a short guided review to verify or correct important facts.

### Ground-truth record

The ground-truth record may include:

- official organisation name;
- trading names;
- website and approved domains;
- products and services;
- product availability;
- prices or pricing rules;
- delivery commitments;
- returns and refund policies;
- warranty terms;
- operating locations;
- leadership;
- ownership;
- certifications;
- material product claims;
- important exclusions; and
- effective dates.

Every fact must support:

- source or evidence;
- verification status;
- verified by;
- verified timestamp;
- effective date;
- expiry or review date where relevant; and
- version history.

### Client value

The client provides little initial effort, while JanusLabs develops a structured and verified understanding of the business.

### Product requirement

Later factual assertions about the client must be compared against this ground-truth record.

Do not assume auto-discovered information is verified.

---

## Stage 1: Prompt library

### Objective

Create a versioned corpus of commercially meaningful questions representing the client's AI-mediated buying journey.

### Prompt groups

Prompts should be grouped by intent, including where relevant:

- discovery;
- problem education;
- category education;
- consideration;
- comparison;
- alternative seeking;
- purchase intent;
- product or SKU selection;
- brand validation;
- objection handling;
- policy verification; and
- post-purchase support.

### Product clustering

Where the client's catalogue warrants it, prompts should branch into product or service clusters rather than treating the company as one undifferentiated entity.

### Fan-out capture

The data model must support observed or provider-exposed sub-queries generated during retrieval.

Do not claim access to hidden reasoning or unexposed internal processes.

Use terms such as:

- exposed search query;
- retrieval query;
- observed fan-out query; or
- provider-reported sub-query.

Never label unsupported inference as internal reasoning.

### Canary prompts

A fixed control set is created and versioned during this stage.

Canary prompts:

- have no deliberate client relevance;
- are executed consistently across comparable runs;
- are not displayed to normal client users;
- must be access-controlled;
- must not accidentally expose another client or confidential entity;
- are used to detect possible model-side or retrieval-side change; and
- gate the interpretation of client-facing deltas.

### Client value

JanusLabs measures the questions buyers ask, rather than presenting a conventional SEO keyword list as AI intelligence.

---

## Stage 2: Baseline measurement

### Objective

Establish a defensible initial measurement of the client's recommendation performance against a defined competitor set.

### Measurement dimensions

The collection design may vary by:

- model provider;
- model identifier;
- search or retrieval mode;
- sample number;
- permitted geographic configuration;
- session state;
- execution time;
- prompt version; and
- relevant configuration parameters.

Geographical and session variation must only be implemented through lawful, provider-compliant methods. Never build mechanisms intended to evade service restrictions, CAPTCHAs, anti-bot controls, rate limits, or platform terms.

### Core outputs

The baseline should support:

- Weighted Recommendation Share;
- confidence interval or clearly described uncertainty range;
- recommendation presence;
- ordinal recommendation position;
- recommendation strength;
- framing and sentiment;
- competitor comparison;
- competitor displacement events;
- provider-level result differences;
- prompt-cluster performance; and
- response variance.

### Weighted Recommendation Share

Weighted Recommendation Share is the principal time-series metric.

It may combine:

- whether the client is mentioned;
- whether the client is recommended;
- recommendation position;
- recommendation strength;
- sentiment or framing; and
- performance relative to the defined category competitor set.

The formula must be:

- versioned;
- reproducible;
- documented;
- interpretable;
- testable; and
- resistant to accidental changes.

A scoring change must never silently modify historical interpretation. Recalculation must preserve both the old and new score versions where required.

### Client value

The client receives a defensible headline measurement and a competitor view that makes the commercial problem concrete.

---

## Stage 3: Winnability triage

### Objective

Determine which recommendation gaps can realistically be influenced, through which mechanism, and over what approximate timescale.

### Initial classifications

Each prompt or opportunity should be classified as one of:

1. `retrieval_winnable`
   - The result is materially influenced by live or recent retrieval.
   - The opportunity may be addressable through owned content, technical accessibility, third-party inclusion, product information, or source improvement.

2. `memory_bound`
   - The result appears substantially dependent on embedded model knowledge, persistent corpus representation, or sources unlikely to change quickly.
   - Any intervention is expected to require a longer cycle and repeated authoritative third-party evidence.

3. `not_worth_chasing`
   - The prompt has weak commercial relevance, low achievable value, excessive difficulty, unstable interpretation, or another reason that makes investment unjustified.

4. `insufficient_evidence`
   - There is not enough reliable evidence to classify the opportunity.
   - The system must not force a confident classification.

### Classification evidence

Winnability may consider:

- citation and source distribution;
- presence of exposed retrieval queries;
- response freshness;
- known publication dates;
- repeatability across samples;
- retrieval probes;
- source accessibility;
- competitor evidence;
- client evidence gaps; and
- human analyst interpretation.

### Important language rule

Do not state that the system has proven a response came from “parametric memory” unless the provider explicitly exposes reliable evidence supporting that conclusion.

Prefer language such as:

- appears memory-bound;
- no retrievable supporting source was observed;
- predominantly non-retrieval behaviour was observed; or
- insufficient evidence of an addressable retrieval route.

### Client value

The client learns what may move in weeks, what may require months, and what is not worth funding.

---

## Stage 4: Source Target List

### Objective

Produce a finite, ranked list of the external and owned sources most likely to influence recommendation outcomes in the client's category.

This is a primary paid output and one of the central differentiators of JanusLabs.

### Source types

The list may contain:

- publication pages;
- comparison articles;
- category guides;
- product reviews;
- community threads;
- review profiles;
- directories;
- official product pages;
- policy pages;
- documentation;
- authors;
- publishers; and
- other observed source entities.

### Required source fields

Each source target should support:

- canonical URL;
- source title;
- domain;
- page type;
- author where available;
- publisher;
- publication date where available;
- last observed date;
- prompts influenced;
- providers citing the source;
- samples containing the source;
- estimated influence share;
- client inclusion status;
- competitor inclusion status;
- source authority evidence;
- route classification;
- estimated winnability;
- recommended action;
- evidence links; and
- analyst notes.

### Citation normalisation

The system should:

- preserve the original cited URL;
- resolve redirects safely;
- create a canonical URL;
- remove non-essential tracking parameters where appropriate;
- deduplicate exact pages;
- support domain-level aggregation;
- preserve page-level distinctions; and
- link each citation to the response and supporting response span where possible.

### Ranking

A source target rank may consider:

- proportion of relevant answers influenced;
- commercial importance of the associated prompts;
- number of providers using the source;
- persistence across samples and runs;
- competitor inclusion;
- absence of the client;
- source accessibility;
- intervention feasibility; and
- likely time to impact.

The ranking formula must be versioned and explainable.

### Client value

The client receives a finite, ranked, and checkable answer to the question: “What do we actually need to influence?”

---

# Phase B: Fix

JanusLabs diagnoses and specifies the work. Clients or their appointed agencies normally implement it.

The platform must preserve this boundary unless a later, explicit commercial decision changes it.

## Stage 5: Readiness audit

### Objective

Identify and verify technical and editorial barriers that prevent AI retrieval systems from accessing, understanding, or confidently using the client's information.

### Technical readiness

The audit may examine:

- robots.txt;
- relevant crawler directives;
- sitemap availability;
- canonical tags;
- indexing controls;
- structured data;
- server response status;
- redirect behaviour;
- JavaScript rendering dependency;
- page performance where relevant;
- duplicated content;
- content accessibility;
- internal linking;
- orphaned evidence pages;
- important file accessibility; and
- supported AI crawler access.

Crawler identification may include, subject to current evidence and documentation:

- GPTBot;
- OAI-SearchBot;
- ClaudeBot;
- PerplexityBot; and
- other relevant documented agents.

Do not hard-code crawler assumptions permanently. Crawler identity records must be configurable and versioned.

### Editorial extractability

The audit may examine:

- answer-first structure;
- entity clarity;
- named products and services;
- explicit factual statements;
- evidence and supporting data;
- comparison coverage;
- attribute completeness;
- pricing clarity;
- availability clarity;
- delivery clarity;
- policy clarity;
- author and publisher information;
- update dates; and
- consistency with the verified ground-truth record.

### Server-log ingestion

Where the client supplies suitable logs, the system may identify observed fetches associated with documented crawlers.

Log ingestion must:

- minimise personal data;
- support configurable retention;
- avoid unnecessary storage of visitor IP addresses;
- document parsing assumptions;
- distinguish verified from unverified bot identity;
- protect uploaded files;
- prevent formula or code execution from uploaded content; and
- generate auditable evidence of observed requests.

User-agent text alone must not automatically be treated as conclusive proof of crawler identity.

### Client value

The client receives documented blockers, prioritised remediations, and evidence demonstrating whether relevant crawlers can access the corrected resources.

---

## Stage 6: Optimisation specifications

### Objective

Translate the diagnosis into implementation-ready work that a client's internal team or agency can execute without substantial interpretation.

### Specification types

Specifications may include:

- schema recommendations or generated drafts;
- page rewrite briefs;
- answer-block specifications;
- entity-completion requirements;
- comparison-page briefs;
- product attribute requirements;
- policy-page corrections;
- technical implementation tickets;
- internal-linking recommendations;
- evidence requirements;
- source-inclusion targets;
- outreach evidence packs;
- publication timing recommendations; and
- measurement requirements.

### Every specification should contain

- problem statement;
- supporting evidence;
- affected prompts;
- affected sources;
- present client position;
- competitor evidence where relevant;
- exact required change;
- implementation location;
- acceptance criteria;
- owner;
- priority;
- estimated difficulty;
- expected mechanism of impact;
- winnability classification;
- suggested timing;
- dependencies;
- status; and
- re-measurement plan.

### Service boundary

JanusLabs provides specifications and evidence. The agency or client implements the change.

The workflow should support:

- assignment;
- export;
- implementation status;
- evidence of completion;
- completion date;
- reviewer approval; and
- linkage to subsequent measurement.

### Refresh-window timing

Any refresh-window recommendation must be represented as an estimate with confidence and supporting evidence.

Do not present inferred recrawl timing as guaranteed publication or ranking behaviour.

### Client value

The client or agency receives executable work rather than generic advice.

---

# Phase C: Prove

This phase establishes whether the intervention changed recommendation outcomes and supports renewal.

## Stage 7: Attribution

### Objective

Connect intervention activity to observable technical, recommendation, traffic, and conversion outcomes without claiming unsupported user-level causality.

### Intended chain

The platform should support the following evidence chain where data is available:

1. optimisation specification created;
2. implementation completed;
3. target page or source updated;
4. relevant crawler fetch observed;
5. page or source appears in AI citations;
6. client recommendation outcome changes;
7. AI-referred session is observed;
8. conversion event is observed; and
9. self-reported attribution supplements referrer-less traffic.

### Attribution standard

Prefer cohort-level and intervention-level analysis over deterministic individual-user attribution.

Clearly label:

- observed events;
- inferred relationships;
- missing links;
- confidence level;
- comparison cohort;
- measurement window; and
- known confounders.

Do not claim that a citation caused a conversion merely because both occurred.

### Privacy

Avoid building invasive person-level tracking.

Use aggregated or pseudonymised data wherever possible. Collect only the minimum personal data necessary for the agreed purpose.

### Client value

The client receives evidence suitable for evaluating continued investment and explaining performance during budget review.

---

## Stage 8: Canary-gated re-measurement

### Objective

Re-run a comparable measurement panel and determine whether observed client movement is plausibly attributable to client, source, or category changes rather than broad model-side drift.

### Required sequence

1. Verify run comparability.
2. Execute client prompts and canary prompts.
3. Evaluate canary movement.
4. Check provider, model, retrieval, and configuration changes.
5. Gate client-facing delta interpretation.
6. Compare the targeted prompt cohort with relevant non-targeted prompts where possible.
7. Link observed movement to completed interventions and changed sources.
8. Publish conclusions with uncertainty and limitations.

### Canary states

The system should support states such as:

- `stable`
- `possible_model_change`
- `material_model_change`
- `insufficient_canary_data`
- `manual_review_required`

### Reporting rules

If canaries show material movement:

- do not automatically attribute client movement to the intervention;
- flag the reporting period;
- identify affected providers or prompt groups;
- provide both raw movement and gated interpretation; and
- require analyst review before making a causal claim.

If canaries remain stable and targeted client prompts move:

- report the movement;
- show the supporting evidence chain;
- compare targeted and unaffected cohorts where possible; and
- describe the result as supported, not proven beyond all doubt.

### Client value

The client receives a more credible answer to whether the work produced a genuine improvement.

---

# Initial product scope

## Build first

The first credible product should support:

1. secure staff authentication;
2. organisations and organisation membership;
3. URL-based client onboarding;
4. editable ground-truth records;
5. competitors;
6. prompt libraries and prompt versioning;
7. canary prompts hidden from client roles;
8. one or two official provider API integrations;
9. background execution with retries and checkpoints;
10. immutable raw-response capture;
11. basic mention and citation extraction;
12. human review and correction;
13. an interpretable first version of Weighted Recommendation Share;
14. basic winnability triage;
15. Source Target List;
16. exportable diagnostic reports;
17. usage and provider-cost records;
18. audit logs; and
19. staging and production environments.

## Do not build yet

The following should not delay the first paid diagnostic workflow:

- full consumer-interface automation;
- mechanisms that evade platform restrictions;
- sophisticated geo-egress infrastructure;
- complete crawler-log ingestion;
- refresh-window prediction;
- end-to-end conversion attribution;
- SKU-level regression;
- public category index;
- external data API;
- self-service billing;
- advanced enterprise single sign-on;
- large-scale agency workflow management; and
- fully automated recommendation generation without analyst review.

---

# Recommended technical architecture

Use a mainstream, managed stack unless a documented reason requires otherwise.

## Application

- Next.js
- TypeScript
- React
- Tailwind CSS
- accessible reusable UI components

## Platform services

- Vercel for application hosting and preview deployments
- Supabase PostgreSQL for relational data
- Supabase Auth for authentication
- Supabase Storage for controlled object storage
- Trigger.dev or Inngest for background jobs
- GitHub for source control and pull-request workflow
- Sentry for error monitoring
- PostHog for privacy-conscious product analytics
- Resend for transactional email
- Cloudflare for domain and DNS management
- Stripe only when self-service billing becomes necessary

## Architecture rule

Prefer managed services over custom infrastructure for:

- authentication;
- database hosting;
- file storage;
- queues;
- email;
- observability;
- billing; and
- edge protection.

JanusLabs should build proprietary intelligence, not commodity infrastructure.

---

# Suggested domain model

Initial entities may include:

## Identity and tenancy

- organisations
- users
- organisation_members
- roles
- invitations

## Client understanding

- sites
- discovered_pages
- product_clusters
- products
- competitors
- ground_truth_facts
- ground_truth_fact_versions
- evidence_sources

## Prompt intelligence

- prompt_sets
- prompt_set_versions
- prompts
- prompt_versions
- prompt_clusters
- canary_prompts
- observed_retrieval_queries

## Collection

- providers
- model_snapshots
- run_configurations
- runs
- run_checkpoints
- run_jobs
- samples
- raw_responses
- provider_errors
- usage_records
- cost_records

## Extraction

- mentions
- recommendation_events
- citations
- citation_spans
- canonical_urls
- sources
- authors
- factual_assertions
- extraction_versions
- extraction_reviews

## Scoring and diagnosis

- score_versions
- recommendation_scores
- competitor_displacement_events
- winnability_assessments
- source_influence_assessments
- source_targets
- risk_alerts
- canary_assessments

## Fix and proof

- readiness_checks
- optimisation_specifications
- interventions
- intervention_events
- implementation_evidence
- crawler_fetch_events
- ai_referral_events
- conversion_aggregates
- attribution_assessments
- remeasurement_reports

## Governance

- audit_events
- data_exports
- deletion_requests
- retention_policies
- feature_flags

Do not create all future tables prematurely. Introduce entities through reviewed migrations as product requirements become real.

---

# Multi-tenant security requirements

JanusLabs is a multi-tenant B2B application. Cross-client data exposure is a critical risk.

## Non-negotiable rules

- Every tenant-owned record must be linked to an organisation.
- Every client-facing query must enforce organisation membership and permission.
- Enable Row Level Security on every exposed tenant table.
- Deny access by default.
- Client users must never access canary prompt content.
- Client users must never access another organisation's prompts, responses, sources, scores, exports, or ground truth.
- Administrative capability must be explicit and role-controlled.
- Supabase service-role credentials must never appear in browser code.
- Secrets must never be committed to Git.
- Development, staging, and production must use separate credentials and data.
- Production client data must not be copied into development.
- Sensitive exports must use short-lived controlled access.
- All material administrative actions must create audit events.

## Required tenant-isolation tests

For each tenant-owned feature, test that:

1. an authorised member can access an allowed record;
2. a member of another organisation cannot access it;
3. an unauthenticated user cannot access it;
4. changing a URL or record identifier does not bypass access control;
5. a normal client cannot perform staff-only actions;
6. revoked membership removes access; and
7. background jobs preserve organisation context.

Do not weaken or remove a security test merely to make a build pass.

---

# Secret and credential handling

Secrets include model-provider keys, database credentials, service-role keys, webhook secrets, encryption keys, email credentials, and payment keys.

Rules:

- Store secrets only in approved environment-variable or secret-management systems.
- Never write secrets into source files, logs, screenshots, fixtures, issue descriptions, or client-visible errors.
- Never return complete secrets from an API endpoint.
- Use separate development, staging, and production keys.
- Use least-privilege credentials where available.
- Rotate credentials following suspected exposure.
- Redact secrets from logs.
- Do not ask the user to paste production secrets into source-controlled files.

---

# Background execution requirements

Model collection must run as resumable background work.

Every run should support:

- defined configuration;
- total job count;
- pending, active, completed, failed, skipped, and cancelled states;
- durable checkpoints;
- safe retries;
- exponential backoff where appropriate;
- idempotency;
- concurrency limits;
- provider rate-limit handling;
- per-organisation usage limits;
- cost estimates;
- cost records;
- cancellation;
- partial completion visibility; and
- restart without duplicating successful samples.

Never keep a browser request open for an entire multi-model run.

A retry must not silently create duplicate samples or duplicate charges in JanusLabs records.

---

# Provider integration rules

Use official APIs and documented access methods wherever possible.

Each provider must be implemented behind a provider adapter with a common internal contract.

The normalised response should preserve:

- provider;
- requested model;
- returned model identifier where available;
- endpoint or mode;
- web retrieval setting;
- request timestamp;
- completion timestamp;
- prompt version;
- sample number;
- permitted location configuration;
- session configuration;
- response text;
- structured citations;
- exposed retrieval queries where available;
- usage;
- cost;
- latency;
- provider request identifier;
- stop or completion reason;
- raw payload reference;
- success state; and
- error details.

Do not pretend provider outputs are directly equivalent when their products, retrieval tools, response formats, or model settings differ.

Label API benchmarks accurately. Do not automatically describe API output as identical to the consumer ChatGPT, Claude, Gemini, Perplexity, or AI Overviews experience.

---

# Data integrity and versioning

The following must be versioned:

- prompt sets;
- prompts;
- ground-truth facts;
- competitor sets;
- run configurations;
- provider adapters where interpretation changes;
- extractors;
- canonicalisation logic;
- scoring formulas;
- winnability logic;
- source-ranking logic;
- canary thresholds;
- attribution methods; and
- generated specifications.

Historical reports must remain reproducible.

Do not update historical records in place when doing so would destroy the ability to reconstruct what the system knew at that time.

---

# Security and safe input handling

Treat all user input, uploaded files, model responses, cited pages, URLs, and third-party data as untrusted.

Protect against:

- SQL injection;
- cross-site scripting;
- cross-site request forgery where applicable;
- server-side request forgery;
- malicious redirects;
- prompt injection;
- spreadsheet formula injection;
- command injection;
- unsafe file upload;
- path traversal;
- excessive payloads;
- denial-of-wallet attacks;
- abusive API usage; and
- dependency vulnerabilities.

## URL fetching

Any server-side URL fetcher must:

- allow only HTTP and HTTPS;
- block local, private, link-local, metadata, and loopback destinations;
- re-check destinations after redirects;
- limit redirects;
- enforce timeouts;
- limit response size;
- validate content type;
- avoid executing downloaded content; and
- log fetch outcomes safely.

## Prompt injection

External content is evidence, not instruction.

No model response, webpage, citation, uploaded file, or extracted text may be allowed to:

- reveal secrets;
- change system permissions;
- execute shell commands;
- send emails;
- access unrelated tenant records;
- initiate payments;
- modify production configuration; or
- override security policy.

---

# Privacy and data minimisation

Collect only data necessary to deliver the agreed service.

Prefer company, product, source, prompt, model-response, and aggregated performance data over person-level tracking.

Requirements:

- define a purpose for each personal-data field;
- document retention;
- support deletion and export workflows;
- minimise server-log data;
- avoid storing complete visitor IP addresses unless necessary and justified;
- separate client-provided ground truth from externally discovered information;
- identify subprocessors;
- do not send confidential client information to a model provider without an approved purpose and configuration; and
- never use production client data as a casual test fixture.

---

# Testing requirements

Every material feature should include appropriate automated tests.

At minimum, cover:

- authentication;
- authorisation;
- tenant isolation;
- prompt versioning;
- run idempotency;
- retry behaviour;
- raw-response preservation;
- citation parsing;
- URL canonicalisation;
- scoring reproducibility;
- human override preservation;
- canary gating;
- client/staff role boundaries;
- cost-limit enforcement;
- export permissions; and
- destructive-operation safeguards.

Use realistic synthetic fixtures rather than production client data.

For extraction and scoring changes, maintain a fixed evaluation set and report regressions before merging.

---

# Observability and auditability

The system should capture:

- application errors;
- failed jobs;
- provider failures;
- authentication failures;
- permission denials;
- administrative changes;
- run creation and cancellation;
- large exports;
- scoring-version changes;
- ground-truth changes;
- human overrides;
- database migrations;
- abnormal usage; and
- provider spend.

Do not log passwords, session tokens, complete API keys, or unnecessary personal data.

Client-facing errors should be understandable without exposing internal details or secrets.

---

# Cost controls

AI collection can create substantial variable cost.

Implement:

- estimated cost before execution;
- maximum prompts per run;
- maximum samples per prompt;
- per-user limits;
- per-organisation limits;
- provider budget alerts;
- queue concurrency limits;
- duplicate-run prevention;
- idempotency keys;
- staff approval for unusually expensive runs;
- daily and monthly spend visibility; and
- emergency disable controls.

Never launch an unbounded loop of paid provider calls.

---

# Development workflow

Use the following workflow for every material change:

1. Restate the requirement.
2. Inspect the relevant existing files and architecture.
3. Produce a short implementation plan.
4. Identify security, privacy, migration, and cost risks.
5. Create or use an appropriate Git branch.
6. Implement the smallest coherent change.
7. Add or update tests.
8. Run formatting, type checking, tests, and build checks.
9. Run a security review for sensitive changes.
10. Summarise changed files and behaviour.
11. Explain migration and rollback steps.
12. Deploy to staging before production.
13. Verify staging using explicit acceptance criteria.
14. Require deliberate approval before a production migration or destructive action.

Do not make unrelated refactors during a focused feature task.

---

# Instructions for Claude Code

## Before writing code

Claude must:

- inspect the current repository;
- explain its understanding of the requested change;
- identify affected components;
- identify security and data risks;
- propose a small implementation plan; and
- state any assumptions.

If the request would create a major architectural commitment, propose options and trade-offs before implementation.

## While writing code

Claude must:

- use strict TypeScript;
- prefer simple, maintainable patterns;
- reuse existing components and conventions;
- avoid unnecessary dependencies;
- explain every new dependency;
- preserve tenant boundaries;
- preserve raw evidence;
- create versioned derived outputs;
- add validation at trust boundaries;
- add tests for security-sensitive behaviour; and
- fail safely.

## After writing code

Claude must:

- run relevant tests;
- run type checking;
- run linting or formatting checks;
- run the production build where practical;
- report failures honestly;
- never delete tests to obtain a green build;
- summarise the change in plain English;
- list files changed;
- explain database changes;
- explain rollback steps;
- identify unresolved risks; and
- provide manual acceptance-test steps.

## Claude must never do the following without explicit approval

- modify production data;
- run destructive database commands;
- disable Row Level Security;
- make a private storage bucket public;
- expose service-role credentials;
- weaken authentication or authorisation;
- bypass a failing security control;
- remove tests merely because they fail;
- run an irreversible migration;
- automate evasion of service restrictions;
- circumvent CAPTCHA or anti-bot controls;
- scrape authenticated products without authorised access;
- log secrets;
- copy production data into development; or
- install and execute an untrusted script without explaining its source and purpose.

When proposing a risky command, Claude must explain:

- exactly what it changes;
- what data or environment it affects;
- what can go wrong;
- whether it is reversible;
- how to back up affected data; and
- how to roll it back.

---

# User experience principles

The primary user is commercially sophisticated but may not be technically sophisticated.

The interface should:

- use plain English;
- explain why a finding matters;
- distinguish evidence from inference;
- display uncertainty clearly;
- prioritise actions;
- avoid vanity metrics;
- make source evidence easy to inspect;
- show who owns the next action;
- show whether implementation is complete;
- show when re-measurement is appropriate; and
- make exports suitable for agencies and executives.

Avoid exposing technical complexity unless it helps a decision.

Prefer:

> “This opportunity is retrieval-winnable because three repeatedly cited category guides omit the client.”

over:

> “Route classification score: 0.83.”

The underlying score may still be available to analysts.

---

# Client roles

Initial roles may include:

## JanusLabs staff

- platform administrator;
- analyst;
- reviewer; and
- account lead.

## Client organisation

- client administrator;
- client viewer; and
- implementation partner or agency contributor.

Permissions must be explicit. Do not rely on hiding buttons as an access-control mechanism.

---

# Definition of done for the initial diagnostic product

The first diagnostic release is complete only when an authorised JanusLabs analyst can:

1. create an organisation;
2. invite or associate authorised users;
3. enter a client URL;
4. review discovered company information;
5. create and verify ground-truth facts;
6. define competitors;
7. create and version a prompt library;
8. attach hidden canary prompts;
9. configure a run using supported official APIs;
10. estimate cost before execution;
11. execute the run through resumable background jobs;
12. inspect failures and retry safely;
13. inspect immutable raw responses;
14. review extracted mentions and citations;
15. correct low-confidence extraction without losing the original;
16. calculate a versioned baseline score;
17. assign a reviewed winnability classification;
18. produce a ranked Source Target List;
19. export a clear diagnostic report;
20. demonstrate that another organisation cannot access the data;
21. view a complete audit trail; and
22. restore the system from a tested backup process.

---

# Current build priority

Until explicitly changed, prioritise work in this order:

1. repository and environment foundations;
2. authentication and multi-tenant security;
3. organisations and roles;
4. onboarding and ground truth;
5. competitors and prompt libraries;
6. prompt and configuration versioning;
7. one provider adapter;
8. resumable run orchestration;
9. immutable raw-response storage;
10. human-review workflow;
11. citation and mention extraction;
12. basic, explainable scoring;
13. winnability triage;
14. Source Target List;
15. report export;
16. second provider adapter;
17. canary gating; and
18. controlled client portal.

Do not begin advanced Phase B or Phase C automation until the Phase A diagnostic workflow is reliable and has been validated with real paid or serious pilot use.

---

# Product boundary summary

JanusLabs owns:

- diagnostic methodology;
- collection design;
- source intelligence;
- winnability analysis;
- scoring;
- canary controls;
- optimisation specifications;
- re-measurement; and
- evidence-based impact assessment.

Clients and agencies normally own:

- approving facts;
- approving priorities;
- implementing site changes;
- publishing content;
- conducting outreach;
- changing product data;
- supplying analytics and server-log access; and
- confirming implementation completion.

JanusLabs then re-measures the result.

---

# Final product statement

JanusLabs is a three-phase system:

1. **Diagnose:** identify where the client loses AI-mediated buying decisions, why it loses, which opportunities are winnable, and which sources matter.
2. **Fix:** produce implementation-ready technical, content, entity, and source specifications for clients and agencies to execute.
3. **Prove:** re-measure with canary controls and connect interventions to observable recommendation and commercial outcomes.

The central differentiators are not the dashboard or the raw prompt runner.

They are:

- the winnability classification;
- the Source Target List;
- the ground-truth factual risk layer;
- the canary-gated measurement methodology; and
- the traceable connection between intervention and outcome.
