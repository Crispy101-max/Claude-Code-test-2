"""File logging for Janus.

Every command logs to a rotating file. The console stays quiet unless something
warrants attention, or the user passes -v.

CLAUDE.md (Observability and auditability) forbids logging secrets. The redacting
filter below is a backstop, not a licence to pass secrets to the logger.
"""

from __future__ import annotations

import logging
import logging.handlers
import os
import re
from pathlib import Path

DEFAULT_LOG_DIR = Path("logs")
LOG_FILENAME = "janus.log"
MAX_BYTES = 5 * 1024 * 1024
BACKUP_COUNT = 5

_FILE_FORMAT = "%(asctime)s %(levelname)-8s %(name)s %(message)s"
_CONSOLE_FORMAT = "%(levelname)s: %(message)s"

# Backstop redaction. Matches provider key shapes and anything that looks like a
# key=value pair for a sensitive-sounding name.
_REDACTIONS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"sk-ant-[A-Za-z0-9_\-]{8,}"), "sk-ant-***REDACTED***"),
    (
        re.compile(
            r"(?i)\b(api[_-]?key|secret|token|password|authorization)\b(\s*[:=]\s*)\S+"
        ),
        r"\1\2***REDACTED***",
    ),
)


class SuppressConsoleFilter(logging.Filter):
    """Drop records the CLI is going to print to the console itself.

    Errors still reach the log file; this only stops the user seeing the same
    message twice.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        return not getattr(record, "cli_reported", False)


class RedactingFilter(logging.Filter):
    """Strip anything that looks like a credential from log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = self._scrub(str(record.getMessage()))
        record.args = ()
        return True

    @staticmethod
    def _scrub(text: str) -> str:
        for pattern, replacement in _REDACTIONS:
            text = pattern.sub(replacement, text)
        return text


def log_dir() -> Path:
    return Path(os.environ.get("JANUS_LOG_DIR") or DEFAULT_LOG_DIR)


def configure(verbose: bool = False, quiet: bool = False) -> Path:
    """Install the file and console handlers. Returns the log file path.

    Safe to call more than once; handlers are replaced, not stacked.
    """
    directory = log_dir()
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / LOG_FILENAME

    root = logging.getLogger("janus")
    root.setLevel(logging.DEBUG)
    for handler in list(root.handlers):
        root.removeHandler(handler)
        handler.close()

    file_handler = logging.handlers.RotatingFileHandler(
        path, maxBytes=MAX_BYTES, backupCount=BACKUP_COUNT, encoding="utf-8"
    )
    file_handler.setLevel(logging.DEBUG)
    file_handler.setFormatter(logging.Formatter(_FILE_FORMAT))
    file_handler.addFilter(RedactingFilter())
    root.addHandler(file_handler)

    console = logging.StreamHandler()
    if quiet:
        console.setLevel(logging.ERROR)
    elif verbose:
        console.setLevel(logging.DEBUG)
    else:
        console.setLevel(logging.WARNING)
    console.setFormatter(logging.Formatter(_CONSOLE_FORMAT))
    console.addFilter(RedactingFilter())
    console.addFilter(SuppressConsoleFilter())
    root.addHandler(console)

    root.propagate = False
    return path


def get_logger(name: str) -> logging.Logger:
    """Module logger. Use `get_logger(__name__)`."""
    if name.startswith("janus."):
        return logging.getLogger(name)
    return logging.getLogger(f"janus.{name}")
