# Janus

Measures how AI assistants describe and recommend a brand, and reports on it.

Janus asks AI engines the questions a real buyer would ask about a category —
never naming the client — and records whether the client gets recommended, who
gets recommended instead, and what sources those answers lean on.

**Build status: stage 2 of 6.** The panel generator works end to end. Collection,
extraction, analysis and reporting are stubs that print `not implemented`. See
[CLAUDE.md](CLAUDE.md) for the full stage plan.

## Install

```sh
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
```

`janus generate` calls the Anthropic API and needs a key. Copy `.env.example` to
`.env` and fill it in, or export it directly:

```sh
export ANTHROPIC_API_KEY=sk-ant-...
```

The key is read from the environment only. Janus never writes it to a config
file and never logs it.

## Quick start

```sh
janus db init                                          # create the SQLite store
janus canary verify                                    # check the control panel

cp clients/example-northwind-coffee.yaml clients/my-client.yaml
$EDITOR clients/my-client.yaml                         # set name, url, category, competitors

janus validate --client clients/my-client.yaml         # schema + brand-leak check
janus generate --client clients/my-client.yaml --dry-run   # what would be sent
janus generate --client clients/my-client.yaml --force     # generate the panel
```

`--force` is needed because the example ships with a hand-written panel, and
`generate` refuses to overwrite prompts you may have edited. The previous config
is copied to `.bak` before anything is written.

## Commands

| Command | Purpose |
|---|---|
| `janus generate --client PATH` | Read the client site, generate 40–60 buying-intent questions, write them into the config |
| `janus run --client PATH` | Ask the panel of AI engines *(stub)* |
| `janus extract --client PATH` | Derive mentions and citations *(stub)* |
| `janus analyse --client PATH` | Score the evidence *(stub)* |
| `janus report --client PATH` | Render the PDF report *(stub)* |
| `janus validate --client PATH` | Check the config and confirm no prompt names the client |
| `janus db init \| status \| register` | Database lifecycle |
| `janus canary init \| show \| verify \| load` | The global control panel |

Every client-scoped command takes `--client`. The `db` and `canary` groups are
global by design: one database holds every client, and the canary is a single
shared control set.

Add `-v` for debug output on the console. Everything goes to `logs/janus.log`
regardless.

## Architecture

Four modules, each runnable on its own, communicating only through SQLite:

```
  collection  ──►  raw_responses  ──►  extraction  ──►  citations
                                                             │
                        reporting  ◄──  scores  ◄──  analysis
```

No module imports another — there is a test that enforces this. Each can run as
its own process:

```sh
python -m janus.collection --client clients/my-client.yaml
```

```
src/janus/
  cli.py             command line, --client contract
  config.py          client YAML: load, validate, save, brand terms
  logging_setup.py   rotating file log with credential redaction
  db/                schema and access
  panels/            fetcher (SSRF-guarded), generate, canary
  collection/        stub
  extraction/        stub
  analysis/          stub
  reporting/         stub
```

## The client config

One YAML file per client, in `clients/`. It is meant to be hand-edited —
`generate` writes into it and you correct what it wrote.
`clients/example-northwind-coffee.yaml` is the worked example and documents
every field inline.

The `aliases` list matters more than it looks. Along with the registered name
and the domain's own labels, it defines the terms that are banned from generated
questions. A missing alias is a hole in the measurement.

One limitation: writing the config re-serialises the whole file, so **YAML
comments you add are not preserved** across a `generate`. A `.bak` is written
first. Keep durable notes outside the config until this is addressed.

## Why questions never name the client

The product measures whether AI recommends the client *unprompted*. "Is
Northwind Coffee any good?" measures something much weaker — whether the model
will say nice things when handed the name.

So the generator is told not to name the brand, and then the output is filtered
independently. The filter is the guarantee; the instruction is an optimisation.
`janus validate` re-runs the same check over a hand-edited panel, so an edit
that reintroduces the brand fails before it can reach a run.

## The canary panel

`panels/canary.yaml` holds fifteen questions on generic, stable topics with no
commercial relevance to any client. They run alongside client panels. If the
canary answers move between two runs, something changed on the model side — so a
movement in the client's numbers over the same period cannot be attributed to
the client's own work.

That only holds if the canary never changes, so:

- `janus canary init` refuses to overwrite an existing file, and has no
  `--force` flag
- the file carries a checksum; `janus canary verify` detects any edit
- loading into the database refuses if a stored panel at the same version has a
  different checksum

Canary content is never client-facing.

## Raw evidence is write-once

`raw_responses` is append-only, enforced by SQLite triggers rather than by
application discipline — the guarantee holds no matter what opens the file.
Corrections and derived values go in other tables, so the original provider
output can always be reconstructed.

Legal deletion and retention are the documented exception, and are deliberately
**not** implemented as a command. Doing one requires explicitly dropping the
guard triggers, performing the authorised deletion, recording it, and recreating
the triggers — an authorised, logged operation, not a CLI flag.

## Fetching client sites safely

A client URL is untrusted input handed to a server-side fetcher, so
`panels/fetcher.py` allows only http/https, refuses private, loopback,
link-local, cloud-metadata, reserved and multicast destinations, re-checks every
redirect hop, caps redirects, timeouts and response size, and validates content
type. Fetched page content is passed to the model as delimited data the system
prompt marks as untrusted — evidence, never instruction.

## Tests

```sh
pytest
```

The suite covers config validation and brand-term matching, the write-once
triggers, the canary guard and drift detection, the generation output filter,
SSRF rejection, and the CLI contract. Generation tests do not call the API — the
filter is tested directly, since it is what enforces the rule.
