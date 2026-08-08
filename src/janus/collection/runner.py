"""Collection: ask the panel questions of AI engines and store the raw answers.

Stage 1 stub.

Boundary: collection writes runs and raw_responses. It never reads extraction,
analysis or reporting output. Every downstream module reads its input from the
database, so this module can run on its own schedule and on its own machine.

Planned for a later stage:
  - one provider adapter behind a common contract
  - resumable background execution with checkpoints and safe retries
  - idempotency on (run, prompt, sample) so a retry cannot duplicate a charge
  - cost estimate before execution, and a hard per-run cap
"""

from __future__ import annotations

from ..config import ClientConfig
from ..logging_setup import get_logger

log = get_logger(__name__)

NOT_IMPLEMENTED = "not implemented"


def run(config: ClientConfig, db_path: str | None = None) -> str:
    """Execute a collection run for `config`. Stub."""
    log.info("collection.run requested for client=%s (stub)", config.slug)
    return NOT_IMPLEMENTED


def main() -> int:
    """Standalone entry point: `python -m janus.collection --client <path>`."""
    from .._standalone import standalone

    return standalone("collection", run)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
