"""URL safety checks and HTML extraction.

The SSRF tests are the important ones: a client URL is untrusted input handed
to a server-side fetcher.
"""

from __future__ import annotations

import httpx
import pytest

from janus.errors import FetchError
from janus.panels import fetcher


@pytest.mark.parametrize(
    "url",
    [
        "file:///etc/passwd",
        "ftp://example.com/x",
        "gopher://example.com",
        "javascript:alert(1)",
    ],
)
def test_rejects_non_http_schemes(url):
    with pytest.raises(FetchError, match="http"):
        fetcher.assert_fetchable(url)


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/admin",
        "http://localhost:8080/",
        "http://169.254.169.254/latest/meta-data/",   # cloud metadata
        "http://10.0.0.5/internal",
        "http://192.168.1.1/",
        "http://172.16.0.1/",
        "http://[::1]/",
        "http://0.0.0.0/",
    ],
)
def test_rejects_internal_destinations(url):
    with pytest.raises(FetchError):
        fetcher.assert_fetchable(url)


def test_blocked_address_classification():
    assert fetcher._is_blocked_address("127.0.0.1")
    assert fetcher._is_blocked_address("169.254.169.254")
    assert fetcher._is_blocked_address("::1")
    assert fetcher._is_blocked_address("not-an-ip")
    assert not fetcher._is_blocked_address("93.184.216.34")


def test_rejects_url_without_hostname():
    with pytest.raises(FetchError):
        fetcher.assert_fetchable("https:///nohost")


# ----------------------------------------------------------- html parsing ---


HTML = """
<html><head><title>Northwind — Coffee</title>
<meta name="description" content="Direct trade coffee subscriptions.">
<script>var tracking = "should not appear";</script>
<style>body { color: red; }</style>
</head>
<body>
  <h1>Fresh coffee</h1>
  <p>Roasted to order and shipped within 48 hours.</p>
  <a href="/products/single-origin">Single origin</a>
  <a href="/privacy">Privacy</a>
  <a href="https://twitter.com/elsewhere">Twitter</a>
  <a href="mailto:hi@example.com">Email</a>
</body></html>
"""


def parse(html: str, base: str = "https://shop.example/"):
    extractor = fetcher._Extractor()
    extractor.feed(html)
    return extractor, fetcher._absolute_links(base, extractor.hrefs)


def test_extracts_title_and_text():
    extractor, _ = parse(HTML)
    assert extractor.title == "Northwind — Coffee"
    text = extractor.text()
    assert "Roasted to order" in text
    assert "Direct trade coffee subscriptions." in text


def test_drops_script_and_style_content():
    extractor, _ = parse(HTML)
    text = extractor.text()
    assert "should not appear" not in text
    assert "color: red" not in text


def test_links_are_absolute_and_same_origin_only():
    _, links = parse(HTML)
    assert "https://shop.example/products/single-origin" in links
    assert not any("twitter.com" in link for link in links)
    assert not any(link.startswith("mailto:") for link in links)


def test_ranking_prefers_commercial_pages():
    links = [
        "https://a.example/privacy",
        "https://a.example/about",
        "https://a.example/products",
        "https://a.example/blog/post-1",
    ]
    ranked = fetcher.rank_candidate_links(links, limit=3)
    assert ranked[0] == "https://a.example/products"
    assert "https://a.example/privacy" not in ranked
    assert "https://a.example/blog/post-1" not in ranked


def test_ranking_respects_the_limit():
    links = [f"https://a.example/products/{i}" for i in range(20)]
    assert len(fetcher.rank_candidate_links(links, limit=4)) == 4


def test_ranking_skips_the_homepage():
    assert fetcher.rank_candidate_links(["https://a.example/"], limit=3) == []


# ------------------------------------------------- transport-level guards ---
# These use a mock transport rather than the network. The safety checks still
# run in full — the mock only replaces the socket. Hosts below are real,
# publicly-resolving names so assert_fetchable's DNS check behaves normally.

REAL_HOST = "https://pypi.org"


def transport(handler):
    return httpx.MockTransport(handler)


def html_response(body: str = HTML, **kwargs):
    kwargs.setdefault("headers", {"content-type": "text/html; charset=utf-8"})
    return httpx.Response(200, text=body, **kwargs)


def test_follows_a_redirect_and_reports_the_final_url():
    def handler(request):
        if request.url.path == "/":
            return httpx.Response(302, headers={"location": "/products"})
        return html_response()

    page = fetcher.fetch(f"{REAL_HOST}/", transport=transport(handler))
    assert page.final_url.endswith("/products")
    assert "Roasted to order" in page.text


def test_redirect_to_an_internal_address_is_refused():
    """The per-hop check is the point: hop one is public, hop two is not."""
    def handler(request):
        return httpx.Response(302, headers={"location": "http://169.254.169.254/latest/"})

    with pytest.raises(FetchError, match="non-public address"):
        fetcher.fetch(f"{REAL_HOST}/", transport=transport(handler))


def test_redirect_limit_is_enforced():
    def handler(request):
        index = int(request.url.params.get("i", "0"))
        return httpx.Response(302, headers={"location": f"/?i={index + 1}"})

    with pytest.raises(FetchError, match="redirect"):
        fetcher.fetch(f"{REAL_HOST}/?i=0", transport=transport(handler))


def test_redirect_loop_is_detected():
    def handler(request):
        return httpx.Response(302, headers={"location": f"{REAL_HOST}/"})

    with pytest.raises(FetchError, match="redirect"):
        fetcher.fetch(f"{REAL_HOST}/", transport=transport(handler))


def test_oversized_body_is_refused_even_without_content_length():
    def handler(request):
        return html_response("x" * (fetcher.MAX_BYTES + 1024))

    with pytest.raises(FetchError, match="larger than"):
        fetcher.fetch(f"{REAL_HOST}/", transport=transport(handler))


def test_declared_oversize_is_refused_before_reading():
    def handler(request):
        return httpx.Response(
            200,
            text="small",
            headers={
                "content-type": "text/html",
                "content-length": str(fetcher.MAX_BYTES + 1),
            },
        )

    with pytest.raises(FetchError, match="larger than"):
        fetcher.fetch(f"{REAL_HOST}/", transport=transport(handler))


@pytest.mark.parametrize("content_type", ["application/pdf", "image/png", "application/zip"])
def test_unsupported_content_types_are_refused(content_type):
    def handler(request):
        return httpx.Response(200, text="...", headers={"content-type": content_type})

    with pytest.raises(FetchError, match="content type"):
        fetcher.fetch(f"{REAL_HOST}/", transport=transport(handler))


def test_http_error_status_is_reported():
    def handler(request):
        return httpx.Response(404, text="gone", headers={"content-type": "text/html"})

    with pytest.raises(FetchError, match="404"):
        fetcher.fetch(f"{REAL_HOST}/", transport=transport(handler))


def test_redirect_without_location_is_reported():
    def handler(request):
        return httpx.Response(302)

    with pytest.raises(FetchError, match="Location"):
        fetcher.fetch(f"{REAL_HOST}/", transport=transport(handler))


def test_fetch_site_skips_a_failing_subpage():
    """One bad subpage must not abort panel generation."""
    def handler(request):
        if request.url.path == "/":
            return html_response(
                '<html><body><a href="/products">p</a><a href="/pricing">c</a></body></html>'
            )
        if request.url.path == "/products":
            return html_response("<html><body>Beans and blends</body></html>")
        return httpx.Response(500, text="boom", headers={"content-type": "text/html"})

    pages = fetcher.fetch_site(f"{REAL_HOST}/", max_pages=3, transport=transport(handler))

    urls = [page.final_url for page in pages]
    assert any(url.endswith("/products") for url in urls)
    assert not any(url.endswith("/pricing") for url in urls)   # the 500 was skipped
    assert len(pages) == 2                                      # homepage + products


def test_fetch_site_propagates_a_homepage_failure():
    """With no homepage there is nothing to generate from — this must not be silent."""
    def handler(request):
        return httpx.Response(500, text="boom", headers={"content-type": "text/html"})

    with pytest.raises(FetchError):
        fetcher.fetch_site(f"{REAL_HOST}/", max_pages=3, transport=transport(handler))


def test_fetch_site_honours_max_pages():
    def handler(request):
        if request.url.path == "/":
            links = "".join(f'<a href="/products/{i}">p{i}</a>' for i in range(10))
            return html_response(f"<html><body>{links}</body></html>")
        return html_response("<html><body>A product page</body></html>")

    pages = fetcher.fetch_site(f"{REAL_HOST}/", max_pages=3, transport=transport(handler))
    assert len(pages) == 3
