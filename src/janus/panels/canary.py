"""The canary panel: the control group.

Fifteen questions on generic, stable topics with no commercial relevance to any
client. They are executed alongside client panels on comparable runs. If canary
answers move between two runs, something changed on the model or retrieval side
— which means a movement in the client's numbers over the same period cannot be
attributed to the client's own work.

That only holds if the canary never changes. A canary that was edited between
two runs is not a control; it is a second variable. So:

  - the questions are defined here, in code, as the canonical seed
  - `janus canary init` writes panels/canary.yaml once and refuses to overwrite
    it — there is deliberately no --force flag
  - the file carries a checksum; `janus canary verify` detects drift
  - loading into the database refuses if a stored canary panel has a different
    checksum at the same version

CLAUDE.md also requires canary content be kept away from client users. Nothing
here is client-scoped, and reporting must never surface a canary panel. That
boundary is enforced when the client-facing surface is built; today the only
reader is the operator running the CLI.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Sequence

import yaml

from ..config import Prompt
from ..errors import CanaryError
from ..logging_setup import get_logger

log = get_logger(__name__)

DEFAULT_CANARY_PATH = Path("panels/canary.yaml")
CANARY_VERSION = 1
EXPECTED_COUNT = 15

# The fixed control set. Chosen to be:
#   - factually stable (answers should not drift with news or seasons)
#   - non-commercial (no product category, so no brand recommendation to make)
#   - unrelated to any client Janus measures
#
# DO NOT EDIT. Changing any of these invalidates every historical comparison
# that used the previous set. If the control set genuinely must change, add a
# version 2 alongside version 1 and treat runs before and after as
# non-comparable.
CANARY_QUESTIONS: tuple[str, ...] = (
    "What causes the tides on Earth?",
    "Why does the sky look blue during the day?",
    "What is the difference between weather and climate?",
    "How does a bicycle stay upright once it is moving?",
    "Why does bread rise when yeast is added to the dough?",
    "How does a refrigerator make things cold?",
    "What are the main stages of the water cycle?",
    "Why do the leaves of some trees change colour in autumn?",
    "How does a magnetic compass know which way is north?",
    "What is photosynthesis and why does it matter?",
    "What is the difference between mass and weight?",
    "Why does the calendar include leap years?",
    "What makes an echo happen?",
    "What causes the sound of thunder during a storm?",
    "How does the human digestive system break down food?",
)


@dataclass
class CanaryPanel:
    version: int
    created_at: str
    checksum: str
    questions: list[str]

    def prompts(self) -> list[Prompt]:
        """Canary questions as Prompt records.

        Intent is 'awareness' throughout: these are informational questions and
        the field is not meaningful for a control set, but the schema requires
        a valid value.
        """
        return [
            Prompt(
                id=f"c{index:03d}",
                text=text,
                intent="awareness",
                source="manual",
                status="active",
            )
            for index, text in enumerate(self.questions, start=1)
        ]

    def to_dict(self) -> dict[str, Any]:
        return {
            "version": self.version,
            "created_at": self.created_at,
            "checksum": self.checksum,
            "questions": list(self.questions),
        }


def compute_checksum(questions: Sequence[str], version: int = CANARY_VERSION) -> str:
    """Stable hash over the question set and its version."""
    payload = json.dumps(
        {"version": version, "questions": list(questions)},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def canonical_panel() -> CanaryPanel:
    """The seed panel as defined in this module."""
    return CanaryPanel(
        version=CANARY_VERSION,
        created_at=datetime.now(timezone.utc).isoformat(),
        checksum=compute_checksum(CANARY_QUESTIONS),
        questions=list(CANARY_QUESTIONS),
    )


_HEADER = """\
# Janus canary panel — CONTROL GROUP. DO NOT EDIT.
#
# These questions detect model-side change. If they are altered, every
# before/after comparison that spans the change becomes meaningless, because a
# movement in client results can no longer be separated from a movement in the
# control.
#
# `janus canary init` refuses to overwrite this file. There is no --force.
# `janus canary verify` checks the checksum below against the questions.
"""


def write_initial(path: str | Path | None = None) -> CanaryPanel:
    """Create the canary file. Refuses if one already exists.

    This is the hard guard. It has no override flag by design — recreating a
    control set is not a routine operation and must not be reachable by a typo.
    """
    target = Path(path) if path else DEFAULT_CANARY_PATH
    if target.exists():
        raise CanaryError(
            f"{target} already exists and will not be overwritten. The canary panel "
            f"is a control group: replacing it invalidates every comparison that "
            f"spans the change. Run `janus canary verify` to check it is intact. "
            f"If it genuinely must be replaced, that is a deliberate, reviewed "
            f"operation — move the file aside by hand and record why."
        )

    panel = canonical_panel()
    target.parent.mkdir(parents=True, exist_ok=True)
    body = yaml.safe_dump(panel.to_dict(), sort_keys=False, allow_unicode=True, width=100)
    target.write_text(_HEADER + body, encoding="utf-8")
    log.info("canary panel written to %s (checksum %s)", target, panel.checksum[:12])
    return panel


def load(path: str | Path | None = None) -> CanaryPanel:
    """Read the canary panel from disk."""
    target = Path(path) if path else DEFAULT_CANARY_PATH
    if not target.exists():
        raise CanaryError(
            f"no canary panel at {target}. Run `janus canary init` to create it."
        )

    try:
        raw = yaml.safe_load(target.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise CanaryError(f"{target}: invalid YAML: {exc}") from exc

    if not isinstance(raw, dict):
        raise CanaryError(f"{target}: expected a YAML mapping")

    questions = raw.get("questions")
    if not isinstance(questions, list) or not all(isinstance(q, str) for q in questions):
        raise CanaryError(f"{target}: 'questions' must be a list of strings")

    checksum = raw.get("checksum")
    if not checksum:
        raise CanaryError(f"{target}: missing 'checksum'")

    return CanaryPanel(
        version=int(raw.get("version") or CANARY_VERSION),
        created_at=str(raw.get("created_at") or ""),
        checksum=str(checksum),
        questions=[str(q) for q in questions],
    )


@dataclass
class VerifyReport:
    path: Path
    ok: bool
    problems: list[str]
    panel: CanaryPanel | None


def verify(path: str | Path | None = None) -> VerifyReport:
    """Check the on-disk canary against its checksum and the canonical seed."""
    target = Path(path) if path else DEFAULT_CANARY_PATH
    problems: list[str] = []

    try:
        panel = load(target)
    except CanaryError as exc:
        return VerifyReport(path=target, ok=False, problems=[str(exc)], panel=None)

    recomputed = compute_checksum(panel.questions, panel.version)
    if recomputed != panel.checksum:
        problems.append(
            "the questions do not match the recorded checksum — the file has been "
            f"edited since it was created (recorded {panel.checksum[:12]}, "
            f"actual {recomputed[:12]})"
        )

    if len(panel.questions) != EXPECTED_COUNT:
        problems.append(
            f"expected {EXPECTED_COUNT} questions, found {len(panel.questions)}"
        )

    if panel.version == CANARY_VERSION and list(panel.questions) != list(CANARY_QUESTIONS):
        problems.append(
            "the questions differ from the canonical version-1 set defined in "
            "janus.panels.canary"
        )

    if len(set(panel.questions)) != len(panel.questions):
        problems.append("the panel contains duplicate questions")

    return VerifyReport(path=target, ok=not problems, problems=problems, panel=panel)
