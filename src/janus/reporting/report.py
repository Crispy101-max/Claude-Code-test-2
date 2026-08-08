"""Reporting: produce the PDF a marketing team reads.

Stage 1 stub.

Boundary: reporting reads scores and evidence and writes a document. It derives
nothing new — if a number needs calculating it belongs in analysis, so that the
report and the API always agree.

Planned for a later stage:
  - PDF rendering (renderer not chosen yet; it will be a documented dependency)
  - evidence links so any claim in the report can be traced to a raw response
  - explicit labelling of observed result versus inferred cause
"""

from __future__ import annotations

from ..config import ClientConfig
from ..logging_setup import get_logger

log = get_logger(__name__)

NOT_IMPLEMENTED = "not implemented"


def run(config: ClientConfig, db_path: str | None = None) -> str:
    """Render the client report. Stub."""
    log.info("reporting.run requested for client=%s (stub)", config.slug)
    return NOT_IMPLEMENTED


def main() -> int:
    """Standalone entry point: `python -m janus.reporting --client <path>`."""
    from .._standalone import standalone

    return standalone("reporting", run)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
