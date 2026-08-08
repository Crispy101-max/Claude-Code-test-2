"""Janus — measures how AI assistants describe and recommend a brand.

Four modules run independently and communicate only through the SQLite store:

    collection  ask the panel of AI engines, store raw evidence
    extraction  derive mentions and citations from that evidence
    analysis    score the derived data
    reporting   render the client-facing report

Nothing in one imports from another. Each can run as its own process:

    python -m janus.collection --client clients/example-northwind-coffee.yaml
"""

__version__ = "0.2.0"

__all__ = ["__version__"]
