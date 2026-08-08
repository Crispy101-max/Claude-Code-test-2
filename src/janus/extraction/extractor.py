"""Extraction: turn raw responses into structured mentions and citations.

Stage 1 stub.

Boundary: extraction reads raw_responses and writes citations (and, later,
mentions). It never mutates raw_responses — the schema triggers enforce that,
and re-extraction inserts a new set tagged with a new extractor_version rather
than editing what was already derived.

Planned for a later stage:
  - brand and competitor mention detection with confidence values
  - citation parsing, redirect resolution and URL canonicalisation
  - human review and correction that preserves the original machine output
"""

from __future__ import annotations

from ..config import ClientConfig
from ..logging_setup import get_logger

log = get_logger(__name__)

NOT_IMPLEMENTED = "not implemented"
EXTRACTOR_VERSION = "0.0.0"


def run(config: ClientConfig, db_path: str | None = None) -> str:
    """Extract structure from stored raw responses. Stub."""
    log.info("extraction.run requested for client=%s (stub)", config.slug)
    return NOT_IMPLEMENTED


def main() -> int:
    """Standalone entry point: `python -m janus.extraction --client <path>`."""
    from .._standalone import standalone

    return standalone("extraction", run)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
