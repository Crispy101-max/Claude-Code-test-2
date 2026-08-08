"""Analysis: score the extracted evidence.

Stage 1 stub.

Boundary: analysis reads extraction output and writes scores. It performs no
network calls and no provider work, so it can be re-run over historical
evidence at any time — which is the point: a scoring change must be
reproducible against the evidence that existed when the original score was
calculated.

Planned for a later stage:
  - a versioned, documented, testable recommendation-share metric
  - competitor comparison and response variance
  - canary gating before any client-facing delta is interpreted
"""

from __future__ import annotations

from ..config import ClientConfig
from ..logging_setup import get_logger

log = get_logger(__name__)

NOT_IMPLEMENTED = "not implemented"
SCORE_VERSION = "0.0.0"


def run(config: ClientConfig, db_path: str | None = None) -> str:
    """Score the stored evidence for `config`. Stub."""
    log.info("analysis.run requested for client=%s (stub)", config.slug)
    return NOT_IMPLEMENTED


def main() -> int:
    """Standalone entry point: `python -m janus.analysis --client <path>`."""
    from .._standalone import standalone

    return standalone("analysis", run)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
