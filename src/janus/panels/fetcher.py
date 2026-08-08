"""Safe fetching of client web pages.

A client URL is user-supplied input pointed at by a server-side fetcher, which
makes this an SSRF surface. CLAUDE.md ("URL fetching") sets the rules and this
module implements them:

  - http and https only
  - every resolved address is checked; private, loopback, link-local, cloud
    metadata, reserved and multicast destinations are refused
  - redirects are followed manually, re-checking the destination at each hop,
    up to a small limit
  - connect/read timeouts
  - a response size cap, enforced while streaming rather than after
  - content type must be HTML or plain text
  - nothing fetched is executed; it is parsed as text

Page content retrieved here is evidence, never instruction. It is passed to the
model inside a delimited block that the system prompt marks as untrusted.
"""

from __future__ import annotations

import ipaddress
import socket
from dataclasses import dataclass, field
from html.parser import HTMLParser
from typing import Iterable
from urllib.parse import urljoin, urlparse, urlunparse

import httpx

from ..errors import FetchError
from ..logging_setup import get_logger

log = get_logger(__name__)

ALLOWED_SCHEMES = ("http", "https")
ALLOWED_CONTENT_TYPES = ("text/html", "application/xhtml+xml", "text/plain")
MAX_REDIRECTS = 3
MAX_BYTES = 2 * 1024 * 1024
CONNECT_TIMEOUT = 5.0
READ_TIMEOUT = 10.0
USER_AGENT = "JanusBot/0.2 (+brand visibility measurement; contact: operator)"

# Paths worth reading when working out what a company sells, best first.
_PRIORITY_PATH_HINTS: tuple[tuple[str, int], ...] = (
    ("/products", 100),
    ("/product", 95),
    ("/shop", 90),
    ("/collections", 88),
    ("/pricing", 85),
    ("/plans", 84),
    ("/subscribe", 82),
    ("/subscription", 82),
    ("/services", 80),
    ("/solutions", 78),
    ("/how-it-works", 70),
    ("/about", 60),
    ("/faq", 55),
    ("/features", 50),
)

_SKIP_PATH_HINTS = (
    "/privacy", "/terms", "/legal", "/cookie", "/login", "/signin", "/account",
    "/cart", "/checkout", "/basket", "/careers", "/jobs", "/press", "/blog/",
    "/news/", "/search", "/sitemap", "/rss", "/feed",
)


@dataclass
class Page:
    url: str
    final_url: str
    title: str
    text: str
    links: list[str] = field(default_factory=list)

    @property
    def summary(self) -> str:
        return f"{self.final_url} ({len(self.text)} chars)"


class _Extractor(HTMLParser):
    """Pull visible text, the title, and hrefs out of an HTML document."""

    _SKIP_TAGS = {"script", "style", "noscript", "svg", "head", "template", "iframe"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self._chunks: list[str] = []
        self.hrefs: list[str] = []
        self._skip_depth = 0
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in self._SKIP_TAGS:
            self._skip_depth += 1
        elif tag == "title":
            self._in_title = True
        elif tag == "a":
            for key, value in attrs:
                if key == "href" and value:
                    self.hrefs.append(value)
        elif tag == "meta":
            attributes = dict(attrs)
            name = (attributes.get("name") or attributes.get("property") or "").lower()
            if name in ("description", "og:description") and attributes.get("content"):
                self._chunks.append(str(attributes["content"]))
        elif tag in ("br", "p", "div", "li", "tr", "h1", "h2", "h3", "h4"):
            self._chunks.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in self._SKIP_TAGS and self._skip_depth:
            self._skip_depth -= 1
        elif tag == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        # Title first: <title> lives inside <head>, which is a skipped tag, so
        # checking the skip depth before this would discard every title.
        if self._in_title:
            self.title += data.strip()
            return
        if self._skip_depth:
            return
        stripped = data.strip()
        if stripped:
            self._chunks.append(stripped)

    def text(self) -> str:
        joined = " ".join(self._chunks)
        lines = [" ".join(line.split()) for line in joined.split("\n")]
        return "\n".join(line for line in lines if line)


# ------------------------------------------------------------ url safety ----


def _is_blocked_address(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return True
    return bool(
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local        # covers 169.254.169.254 cloud metadata
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
        or (ip.version == 6 and ip.ipv4_mapped and _is_blocked_address(str(ip.ipv4_mapped)))
    )


def assert_fetchable(url: str) -> str:
    """Raise FetchError unless `url` is safe to request. Returns the hostname."""
    parsed = urlparse(url)
    if parsed.scheme not in ALLOWED_SCHEMES:
        raise FetchError(f"refusing {url}: only http and https are allowed")
    if not parsed.hostname:
        raise FetchError(f"refusing {url}: no hostname")

    host = parsed.hostname
    try:
        resolved = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise FetchError(f"cannot resolve {host}: {exc}") from exc

    addresses = {info[4][0] for info in resolved}
    if not addresses:
        raise FetchError(f"cannot resolve {host}")
    for address in addresses:
        if _is_blocked_address(address):
            raise FetchError(
                f"refusing {url}: {host} resolves to a non-public address ({address})"
            )
    return host


def fetch(
    url: str,
    *,
    timeout: float | None = None,
    transport: httpx.BaseTransport | None = None,
) -> Page:
    """Fetch one page with every guard applied. Redirects are checked per hop.

    `transport` is a seam for tests: it lets the redirect, size-cap and
    content-type paths be exercised without a network. It does not bypass any
    safety check — assert_fetchable still runs on every hop.
    """
    current = url
    seen: set[str] = set()
    timeouts = httpx.Timeout(connect=CONNECT_TIMEOUT, read=timeout or READ_TIMEOUT,
                             write=CONNECT_TIMEOUT, pool=CONNECT_TIMEOUT)

    with httpx.Client(follow_redirects=False, timeout=timeouts, transport=transport,
                      headers={"User-Agent": USER_AGENT, "Accept": "text/html,*/*;q=0.5"}) as client:
        for _ in range(MAX_REDIRECTS + 1):
            if current in seen:
                raise FetchError(f"redirect loop at {current}")
            seen.add(current)
            assert_fetchable(current)

            try:
                with client.stream("GET", current) as response:
                    if response.is_redirect:
                        location = response.headers.get("location")
                        if not location:
                            raise FetchError(f"{current}: redirect without a Location header")
                        current = urljoin(current, location)
                        log.debug("redirect -> %s", current)
                        continue

                    if response.status_code >= 400:
                        raise FetchError(f"{current}: HTTP {response.status_code}")

                    content_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
                    if content_type and content_type not in ALLOWED_CONTENT_TYPES:
                        raise FetchError(
                            f"{current}: unsupported content type {content_type!r}"
                        )

                    declared = response.headers.get("content-length")
                    if declared and declared.isdigit() and int(declared) > MAX_BYTES:
                        raise FetchError(f"{current}: response larger than {MAX_BYTES} bytes")

                    body = bytearray()
                    for chunk in response.iter_bytes():
                        body.extend(chunk)
                        if len(body) > MAX_BYTES:
                            raise FetchError(f"{current}: response larger than {MAX_BYTES} bytes")

                    final_url = str(response.url)
                    encoding = response.encoding or "utf-8"
            except httpx.HTTPError as exc:
                raise FetchError(f"{current}: {exc}") from exc

            html = bytes(body).decode(encoding, errors="replace")
            extractor = _Extractor()
            extractor.feed(html)
            links = _absolute_links(final_url, extractor.hrefs)
            page = Page(
                url=url,
                final_url=final_url,
                title=extractor.title.strip(),
                text=extractor.text(),
                links=links,
            )
            log.info("fetched %s", page.summary)
            return page

    raise FetchError(f"{url}: too many redirects (limit {MAX_REDIRECTS})")


def _absolute_links(base: str, hrefs: Iterable[str]) -> list[str]:
    base_host = urlparse(base).hostname or ""
    out: list[str] = []
    seen: set[str] = set()
    for href in hrefs:
        if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        absolute = urljoin(base, href)
        parsed = urlparse(absolute)
        if parsed.scheme not in ALLOWED_SCHEMES:
            continue
        if (parsed.hostname or "") != base_host:
            continue
        # Drop the fragment; keep the query (it can carry the product listing).
        cleaned = urlunparse(parsed._replace(fragment=""))
        if cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
    return out


def rank_candidate_links(links: Iterable[str], limit: int) -> list[str]:
    """Pick the pages most likely to describe what the company sells."""
    scored: list[tuple[int, str]] = []
    for link in links:
        path = (urlparse(link).path or "/").lower().rstrip("/") or "/"
        if any(skip in path for skip in _SKIP_PATH_HINTS):
            continue
        if path == "/":
            continue
        score = 0
        for hint, weight in _PRIORITY_PATH_HINTS:
            if path == hint or path.startswith(hint + "/") or path.startswith(hint + "-"):
                score = max(score, weight)
        if score == 0:
            continue
        # Prefer shallower paths at equal score.
        score -= path.count("/")
        scored.append((score, link))

    scored.sort(key=lambda pair: (-pair[0], len(pair[1])))
    return [link for _, link in scored[:limit]]


def fetch_site(
    url: str, *, max_pages: int = 5, transport: httpx.BaseTransport | None = None
) -> list[Page]:
    """Fetch the homepage plus the highest-value linked pages.

    A page that fails is logged and skipped — a single 404 on a subpage should
    not stop panel generation. A failure on the homepage does propagate: with no
    homepage there is nothing to work from.
    """
    homepage = fetch(url, transport=transport)
    pages = [homepage]
    if max_pages <= 1:
        return pages

    for link in rank_candidate_links(homepage.links, max_pages - 1):
        try:
            pages.append(fetch(link, transport=transport))
        except FetchError as exc:
            log.warning("skipping %s: %s", link, exc)
    return pages
