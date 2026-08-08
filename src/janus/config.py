"""Client configuration: the YAML file every command points at with --client.

One file per client. It carries the brand, the competitor set, and the prompt
panel. It is meant to be hand-edited — `janus generate` writes into it, and the
operator is expected to review and correct what it wrote.

Schema (version 1):

    version: 1
    client:
      slug: northwind-coffee          # filesystem/db-safe identifier
      name: Northwind Coffee Roasters # official name
      url: https://...                # primary website
      category: speciality coffee subscriptions
      aliases: [Northwind, ...]       # other names buyers use for this brand
      description: ...                # optional, free text
    competitors:
      - name: ...
        url: ...                      # optional
        aliases: [...]                # optional
    prompt_panel:
      version: 1
      generated_at: <ISO 8601 or null>
      generator: <string or null>
      prompts:
        - id: p001
          text: "..."
          intent: awareness | comparison | purchase
          source: generated | manual
          status: active | retired
    run_defaults:
      providers: [...]
      samples_per_prompt: 3
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import yaml

from .errors import ConfigError

SCHEMA_VERSION = 1
INTENTS = ("awareness", "comparison", "purchase")
SOURCES = ("generated", "manual")
STATUSES = ("active", "retired")

_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


@dataclass
class Prompt:
    id: str
    text: str
    intent: str
    source: str = "generated"
    status: str = "active"

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "text": self.text,
            "intent": self.intent,
            "source": self.source,
            "status": self.status,
        }


@dataclass
class Competitor:
    name: str
    url: str | None = None
    aliases: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"name": self.name}
        if self.url:
            out["url"] = self.url
        if self.aliases:
            out["aliases"] = list(self.aliases)
        return out


@dataclass
class PromptPanel:
    version: int = 1
    generated_at: str | None = None
    generator: str | None = None
    prompts: list[Prompt] = field(default_factory=list)

    @property
    def active(self) -> list[Prompt]:
        return [p for p in self.prompts if p.status == "active"]

    def to_dict(self) -> dict[str, Any]:
        return {
            "version": self.version,
            "generated_at": self.generated_at,
            "generator": self.generator,
            "prompts": [p.to_dict() for p in self.prompts],
        }


@dataclass
class ClientConfig:
    path: Path
    slug: str
    name: str
    url: str
    category: str
    aliases: list[str] = field(default_factory=list)
    description: str | None = None
    competitors: list[Competitor] = field(default_factory=list)
    prompt_panel: PromptPanel = field(default_factory=PromptPanel)
    run_defaults: dict[str, Any] = field(default_factory=dict)

    # -- brand-name handling -------------------------------------------------

    def brand_terms(self) -> list[str]:
        """Every string that identifies this client to a buyer.

        Used to keep the client's own brand out of its prompt panel: the panel
        exists to test whether AI recommends the client *unprompted*, so naming
        the brand in a question invalidates that measurement.

        Includes the registered name, declared aliases, and the significant
        labels of the primary domain (so 'northwindcoffee.com' contributes
        'northwindcoffee').
        """
        terms: list[str] = [self.name, *self.aliases]

        host = _hostname(self.url)
        if host:
            labels = host.split(".")
            # Drop 'www' and the public suffix-ish tail; keep what's left.
            skip = {"www", "com", "co", "uk", "net", "org", "io", "ai", "shop", "store", "example"}
            terms.extend(label for label in labels if label and label not in skip)

        # Dedupe case-insensitively — the name and a domain label often differ
        # only in case, and reporting both as separate hits is just noise.
        # Keep the longest spelling of each, longest term first, so overlapping
        # matches report the most specific term.
        deduped: dict[str, str] = {}
        for term in terms:
            cleaned = term.strip() if term else ""
            if not cleaned:
                continue
            key = cleaned.lower()
            if key not in deduped or len(cleaned) > len(deduped[key]):
                deduped[key] = cleaned
        return sorted(deduped.values(), key=len, reverse=True)

    def brand_mentions(self, text: str) -> list[str]:
        """Brand terms that appear in `text`, case-insensitively.

        Matching is on word boundaries so 'Northwind' matches 'northwind's' but
        a term like 'ace' does not match 'space'.
        """
        found: list[str] = []
        for term in self.brand_terms():
            if len(term) < 3:
                continue
            if re.search(rf"\b{re.escape(term)}\b", text, flags=re.IGNORECASE):
                found.append(term)
        return found

    # -- serialisation -------------------------------------------------------

    def to_dict(self) -> dict[str, Any]:
        client: dict[str, Any] = {
            "slug": self.slug,
            "name": self.name,
            "url": self.url,
            "category": self.category,
        }
        if self.aliases:
            client["aliases"] = list(self.aliases)
        if self.description:
            client["description"] = self.description

        out: dict[str, Any] = {
            "version": SCHEMA_VERSION,
            "client": client,
            "competitors": [c.to_dict() for c in self.competitors],
            "prompt_panel": self.prompt_panel.to_dict(),
        }
        if self.run_defaults:
            out["run_defaults"] = dict(self.run_defaults)
        return out

    def checksum(self) -> str:
        """Stable hash of the config contents, for audit records."""
        payload = json.dumps(self.to_dict(), sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()

    def save(self, backup: bool = True) -> Path | None:
        """Write the config back to disk.

        Returns the backup path, if one was made.

        Note: this is a full re-serialisation. YAML comments in the original
        file are not preserved — that is why a .bak is written by default.
        """
        backup_path: Path | None = None
        if backup and self.path.exists():
            backup_path = self.path.with_suffix(self.path.suffix + ".bak")
            shutil.copy2(self.path, backup_path)

        text = yaml.safe_dump(
            self.to_dict(), sort_keys=False, allow_unicode=True, width=100
        )
        header = (
            "# Janus client configuration. Hand-edit freely.\n"
            f"# Last written by Janus at {datetime.now(timezone.utc).isoformat()}\n"
        )
        self.path.write_text(header + text, encoding="utf-8")
        return backup_path


def _hostname(url: str) -> str:
    match = re.match(r"^[a-zA-Z][a-zA-Z0-9+.\-]*://([^/?#]+)", url)
    host = match.group(1) if match else url
    host = host.split("@")[-1].split(":")[0]
    return host.lower().strip()


def _require(mapping: dict[str, Any], key: str, where: str) -> Any:
    if key not in mapping or mapping[key] in (None, ""):
        raise ConfigError(f"{where}: missing required field '{key}'")
    return mapping[key]


def _as_list(value: Any, where: str) -> list[Any]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise ConfigError(f"{where}: expected a list, got {type(value).__name__}")
    return value


def load_client(path: str | Path) -> ClientConfig:
    """Read and validate a client config."""
    path = Path(path)
    if not path.exists():
        raise ConfigError(f"client config not found: {path}")

    try:
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise ConfigError(f"{path}: invalid YAML: {exc}") from exc

    if not isinstance(raw, dict):
        raise ConfigError(f"{path}: expected a YAML mapping at the top level")

    version = raw.get("version", SCHEMA_VERSION)
    if version != SCHEMA_VERSION:
        raise ConfigError(
            f"{path}: unsupported config version {version!r} "
            f"(this build understands version {SCHEMA_VERSION})"
        )

    client_block = raw.get("client")
    if not isinstance(client_block, dict):
        raise ConfigError(f"{path}: missing 'client' section")

    slug = str(_require(client_block, "slug", f"{path}: client"))
    if not _SLUG_RE.match(slug):
        raise ConfigError(
            f"{path}: client.slug must be lowercase alphanumeric words joined by "
            f"hyphens (got {slug!r})"
        )

    url = str(_require(client_block, "url", f"{path}: client"))
    if not url.startswith(("http://", "https://")):
        raise ConfigError(f"{path}: client.url must start with http:// or https://")

    competitors: list[Competitor] = []
    for index, entry in enumerate(_as_list(raw.get("competitors"), f"{path}: competitors")):
        if isinstance(entry, str):
            competitors.append(Competitor(name=entry))
            continue
        if not isinstance(entry, dict):
            raise ConfigError(f"{path}: competitors[{index}] must be a mapping or a string")
        name = str(_require(entry, "name", f"{path}: competitors[{index}]"))
        competitors.append(
            Competitor(
                name=name,
                url=entry.get("url"),
                aliases=[str(a) for a in _as_list(entry.get("aliases"), f"{path}: competitors[{index}].aliases")],
            )
        )

    panel = _load_panel(raw.get("prompt_panel"), path)

    config = ClientConfig(
        path=path,
        slug=slug,
        name=str(_require(client_block, "name", f"{path}: client")),
        url=url,
        category=str(_require(client_block, "category", f"{path}: client")),
        aliases=[str(a) for a in _as_list(client_block.get("aliases"), f"{path}: client.aliases")],
        description=client_block.get("description"),
        competitors=competitors,
        prompt_panel=panel,
        run_defaults=raw.get("run_defaults") or {},
    )
    return config


def _load_panel(raw: Any, path: Path) -> PromptPanel:
    if raw is None:
        return PromptPanel()
    if not isinstance(raw, dict):
        raise ConfigError(f"{path}: 'prompt_panel' must be a mapping")

    prompts: list[Prompt] = []
    seen_ids: set[str] = set()
    for index, entry in enumerate(_as_list(raw.get("prompts"), f"{path}: prompt_panel.prompts")):
        where = f"{path}: prompt_panel.prompts[{index}]"
        if not isinstance(entry, dict):
            raise ConfigError(f"{where}: must be a mapping")

        prompt_id = str(entry.get("id") or f"p{index + 1:03d}")
        if prompt_id in seen_ids:
            raise ConfigError(f"{where}: duplicate prompt id {prompt_id!r}")
        seen_ids.add(prompt_id)

        intent = str(_require(entry, "intent", where)).lower()
        if intent not in INTENTS:
            raise ConfigError(f"{where}: intent must be one of {', '.join(INTENTS)} (got {intent!r})")

        source = str(entry.get("source") or "manual").lower()
        if source not in SOURCES:
            raise ConfigError(f"{where}: source must be one of {', '.join(SOURCES)}")

        status = str(entry.get("status") or "active").lower()
        if status not in STATUSES:
            raise ConfigError(f"{where}: status must be one of {', '.join(STATUSES)}")

        prompts.append(
            Prompt(
                id=prompt_id,
                text=str(_require(entry, "text", where)).strip(),
                intent=intent,
                source=source,
                status=status,
            )
        )

    return PromptPanel(
        version=int(raw.get("version") or 1),
        generated_at=raw.get("generated_at"),
        generator=raw.get("generator"),
        prompts=prompts,
    )


def check_brand_leakage(config: ClientConfig) -> list[tuple[Prompt, list[str]]]:
    """Find panel prompts that name the client's own brand.

    A non-empty result means the panel cannot measure unprompted recommendation
    for those prompts.
    """
    findings: list[tuple[Prompt, list[str]]] = []
    for prompt in config.prompt_panel.prompts:
        mentions = config.brand_mentions(prompt.text)
        if mentions:
            findings.append((prompt, mentions))
    return findings
