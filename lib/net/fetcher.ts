/**
 * The only way this application reaches the network.
 *
 * Client sites are untrusted input. Every requirement in CLAUDE.md's "URL
 * fetching" section is enforced here: scheme allowlist, non-public destination
 * rejection, per-hop redirect re-validation, redirect/size/time caps,
 * content-type validation, and no execution of what comes back.
 */

import dns from "node:dns/promises";
import type { LookupFunction } from "node:net";
import { lookup as dnsLookup } from "node:dns";
import { Agent, ProxyAgent, request, type Dispatcher } from "undici";
import { isBlockedHostname, isPublicAddress } from "./address";

export const FETCH_LIMITS = {
  maxRedirects: 4,
  perRequestTimeoutMs: 12_000,
  maxBytes: 2_000_000,
  userAgent: "JanusLabsDiscovery/1.0 (+product ground-truth discovery; contact via site owner)",
} as const;

const ALLOWED_CONTENT_TYPES = [
  "text/html",
  "application/xhtml+xml",
  "text/plain",
  "text/xml",
  "application/xml",
  "application/json",
  "application/ld+json",
];

export type RejectionReason =
  | "scheme"
  | "hostname"
  | "address"
  | "redirect_limit"
  | "content_type"
  | "too_large"
  | "timeout"
  | "network"
  | "status";

export class FetchRejected extends Error {
  readonly reason: RejectionReason;

  constructor(message: string, reason: RejectionReason) {
    super(message);
    this.name = "FetchRejected";
    this.reason = reason;
  }
}

export interface FetchResult {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
  bytes: number;
  redirects: string[];
}

const proxyUrl =
  process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || null;

/**
 * A DNS lookup that refuses to hand back a non-public address.
 *
 * Doing the check inside `lookup` — rather than only before the request —
 * means the address we validate is the address we connect to, which closes
 * the DNS-rebinding window. When traffic goes through a proxy the proxy does
 * its own resolution, so only the pre-flight check applies; that limitation is
 * documented in the README.
 */
const guardedLookup: LookupFunction = (hostname, options, callback) => {
  // Node's overloads allow (hostname, callback); normalise before delegating.
  const cb = (typeof options === "function" ? options : callback) as (
    err: NodeJS.ErrnoException | null,
    address: unknown,
    family?: number,
  ) => void;
  const opts = typeof options === "function" ? {} : options;

  dnsLookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return cb(err, "", 0);
    const list = Array.isArray(addresses) ? addresses : [addresses];
    const safe = list.filter((a) => isPublicAddress(a.address));
    if (safe.length === 0) {
      const blocked: NodeJS.ErrnoException = new Error(
        `Refusing to connect to ${hostname}: it resolves only to non-public addresses.`,
      );
      blocked.code = "EACCES";
      return cb(blocked, "", 0);
    }
    if ((opts as { all?: boolean })?.all) return cb(null, safe as unknown as string);
    return cb(null, safe[0].address, safe[0].family);
  });
};

let dispatcher: Dispatcher | null = null;
function getDispatcher(): Dispatcher {
  if (dispatcher) return dispatcher;
  dispatcher = proxyUrl
    ? new ProxyAgent({ uri: proxyUrl, connectTimeout: FETCH_LIMITS.perRequestTimeoutMs })
    : new Agent({
        connect: { lookup: guardedLookup, timeout: FETCH_LIMITS.perRequestTimeoutMs },
      });
  return dispatcher;
}

/** Validates a URL before any connection is attempted. Throws if unsafe. */
export function assertFetchable(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchRejected(`Not a valid URL: ${raw}`, "scheme");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new FetchRejected(`Only http and https are allowed, not ${url.protocol}`, "scheme");
  }
  if (isBlockedHostname(url.hostname)) {
    throw new FetchRejected(`Refusing to fetch a local or private host: ${url.hostname}`, "hostname");
  }
  return url;
}

/** Pre-flight DNS check. Always runs, including on the proxied path. */
async function assertResolvesPublicly(hostname: string): Promise<void> {
  const literal = hostname.startsWith("[") ? hostname.slice(1, -1) : hostname;
  if (/^[\d.]+$/.test(literal) || literal.includes(":")) {
    if (!isPublicAddress(literal)) {
      throw new FetchRejected(`Refusing to fetch a non-public address: ${literal}`, "address");
    }
    return;
  }
  let records: { address: string }[];
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    // The proxy may resolve names this process cannot. Let the request try;
    // if there is no proxy, the guarded lookup will reject at connect time.
    if (proxyUrl) return;
    throw new FetchRejected(`Could not resolve ${hostname}`, "network");
  }
  if (records.every((r) => !isPublicAddress(r.address))) {
    throw new FetchRejected(`${hostname} resolves only to non-public addresses`, "address");
  }
}

async function readCapped(body: NodeJS.ReadableStream, url: string): Promise<{ text: string; bytes: number }> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    bytes += buf.length;
    if (bytes > FETCH_LIMITS.maxBytes) {
      throw new FetchRejected(
        `${url} exceeded the ${Math.round(FETCH_LIMITS.maxBytes / 1000)}KB response cap`,
        "too_large",
      );
    }
    chunks.push(buf);
  }
  return { text: Buffer.concat(chunks).toString("utf8"), bytes };
}

/**
 * Fetch a URL with every guard applied. Redirects are followed manually so
 * each hop is re-validated rather than trusted because the first one passed.
 */
export async function safeFetch(rawUrl: string, opts: { accept?: string } = {}): Promise<FetchResult> {
  const redirects: string[] = [];
  let current = assertFetchable(rawUrl);

  for (let hop = 0; hop <= FETCH_LIMITS.maxRedirects; hop++) {
    await assertResolvesPublicly(current.hostname);

    let res: Dispatcher.ResponseData;
    try {
      res = await request(current.toString(), {
        method: "GET",
        // undici does not follow redirects unless a redirect interceptor is
        // installed. We deliberately leave it off and handle hops below, so
        // every destination is re-validated instead of trusted.
        dispatcher: getDispatcher(),
        headersTimeout: FETCH_LIMITS.perRequestTimeoutMs,
        bodyTimeout: FETCH_LIMITS.perRequestTimeoutMs,
        headers: {
          "user-agent": FETCH_LIMITS.userAgent,
          accept: opts.accept ?? "text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.5",
          "accept-language": "en",
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/timeout/i.test(message)) throw new FetchRejected(`${current.hostname} timed out`, "timeout");
      throw new FetchRejected(`Could not reach ${current.hostname}: ${message}`, "network");
    }

    const location = res.headers["location"];
    if (res.statusCode >= 300 && res.statusCode < 400 && typeof location === "string") {
      res.body.dump().catch(() => {});
      if (hop === FETCH_LIMITS.maxRedirects) {
        throw new FetchRejected(`More than ${FETCH_LIMITS.maxRedirects} redirects from ${rawUrl}`, "redirect_limit");
      }
      const next = assertFetchable(new URL(location, current).toString());
      redirects.push(next.toString());
      current = next;
      continue;
    }

    const contentTypeHeader = res.headers["content-type"];
    const contentType = (Array.isArray(contentTypeHeader) ? contentTypeHeader[0] : contentTypeHeader ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();

    if (res.statusCode >= 400) {
      res.body.dump().catch(() => {});
      throw new FetchRejected(`${current.toString()} returned HTTP ${res.statusCode}`, "status");
    }

    if (contentType && !ALLOWED_CONTENT_TYPES.includes(contentType)) {
      res.body.dump().catch(() => {});
      throw new FetchRejected(`${current.toString()} served unsupported content type "${contentType}"`, "content_type");
    }

    const { text, bytes } = await readCapped(res.body, current.toString());
    return {
      requestedUrl: rawUrl,
      finalUrl: current.toString(),
      status: res.statusCode,
      contentType: contentType || "text/html",
      body: text,
      bytes,
      redirects,
    };
  }

  throw new FetchRejected(`More than ${FETCH_LIMITS.maxRedirects} redirects from ${rawUrl}`, "redirect_limit");
}
