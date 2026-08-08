"""Shared entry point for running a module on its own.

Each of collection, extraction, analysis and reporting can run as its own
process:

    python -m janus.collection --client clients/example-northwind-coffee.yaml

This exists so the modules stay independently executable without each one
carrying a copy of the same argument parsing.
"""

from __future__ import annotations

import argparse
import sys
from typing import Callable

from .config import ClientConfig, load_client
from .errors import JanusError
from .logging_setup import configure, get_logger


def standalone(module_name: str, run: Callable[..., str]) -> int:
    parser = argparse.ArgumentParser(
        prog=f"python -m janus.{module_name}",
        description=f"Run the Janus {module_name} module on its own.",
    )
    parser.add_argument(
        "--client", required=True, metavar="PATH", help="path to the client YAML config"
    )
    parser.add_argument("--db", metavar="PATH", help="path to the SQLite database")
    parser.add_argument("-v", "--verbose", action="store_true")
    args = parser.parse_args()

    configure(verbose=args.verbose)
    log = get_logger(module_name)

    try:
        config: ClientConfig = load_client(args.client)
        result = run(config, db_path=args.db)
    except JanusError as exc:
        log.error("%s", exc, extra={"cli_reported": True})
        print(f"error: {exc}", file=sys.stderr)
        return 1

    print(f"{module_name}: {result}")
    return 0
