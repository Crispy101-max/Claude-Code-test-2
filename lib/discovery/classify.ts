/**
 * Site-structure mapping.
 *
 * Given the links on a page, work out which ones are likely to carry the
 * facts we still need — the returns policy, the leadership page, the
 * collection this product belongs to — so the fetcher visits a small,
 * justified set of pages rather than crawling the site.
 */

import type { PageRole } from "../types";

interface RolePattern {
  role: PageRole;
  /** Matched against the URL path. */
  path: RegExp;
  /** Matched against the link text. */
  text: RegExp;
  /** Higher wins when a link matches more than one role. */
  weight: number;
}

const PATTERNS: RolePattern[] = [
  { role: "returns", path: /return|refund|exchange/, text: /return|refund|exchange/, weight: 9 },
  { role: "warranty", path: /warrant|guarantee/, text: /warrant|guarantee/, weight: 9 },
  { role: "shipping", path: /shipping|delivery|postage|dispatch/, text: /shipping|delivery|postage/, weight: 9 },
  { role: "privacy", path: /privacy|data-protection|gdpr/, text: /privacy|data protection/, weight: 7 },
  { role: "terms", path: /terms|conditions|legal|t-and-c|tos\b/, text: /terms|conditions/, weight: 7 },
  { role: "leadership", path: /leadership|our-team|the-team|management|founders?|executive|board/, text: /leadership|our team|management team|founders?|executive|board/, weight: 10 },
  { role: "about", path: /about|our-story|who-we-are|company/, text: /about|our story|who we are/, weight: 6 },
  { role: "contact", path: /contact|get-in-touch|support\/?$/, text: /contact|get in touch/, weight: 6 },
  { role: "locations", path: /locations?|stores?|showroom|find-us|branch|where-to-buy|stockist/, text: /locations?|stores?|showroom|find us|stockists?|where to buy/, weight: 8 },
  { role: "pricing", path: /pricing|plans|price-list/, text: /pricing|plans|price list/, weight: 8 },
  { role: "faq", path: /faqs?|help|questions/, text: /faqs?|frequently asked|help cent/, weight: 5 },
  { role: "documentation", path: /docs?|manual|datasheet|specification|instructions|guide/, text: /manual|datasheet|specification|instructions|user guide/, weight: 5 },
  { role: "collection", path: /collections?|category|categories|range|shop\/|products?\/?$|catalog/, text: /view all|shop all|all products|collection|range/, weight: 4 },
];

export function classifyLink(url: string, text: string): { role: PageRole; weight: number } {
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return { role: "other", weight: 0 };
  }
  const label = text.toLowerCase();

  let best: { role: PageRole; weight: number } = { role: "other", weight: 0 };
  for (const pattern of PATTERNS) {
    const hit = pattern.path.test(path) || pattern.text.test(label);
    if (hit && pattern.weight > best.weight) best = { role: pattern.role, weight: pattern.weight };
  }
  return best;
}

export interface Candidate {
  url: string;
  role: PageRole;
  text: string;
  weight: number;
  discoveredVia: string;
}

/**
 * Picks the pages worth fetching: same-host only, one page per role, highest
 * scoring link wins, capped so a run never balloons into a crawl.
 */
export function selectContextPages(
  links: { url: string; text: string }[],
  originHost: string,
  discoveredVia: string,
  limitPerRole = 1,
): Candidate[] {
  const byRole = new Map<PageRole, Candidate[]>();

  for (const link of links) {
    let host: string;
    try {
      host = new URL(link.url).host;
    } catch {
      continue;
    }
    // Stay on the client's own site — third-party links are not ground truth.
    if (host !== originHost) continue;

    const { role, weight } = classifyLink(link.url, link.text);
    if (role === "other" || weight === 0) continue;

    const list = byRole.get(role) ?? [];
    list.push({ url: link.url, role, text: link.text, weight, discoveredVia });
    byRole.set(role, list);
  }

  const chosen: Candidate[] = [];
  for (const [, list] of byRole) {
    list.sort((a, b) => b.weight - a.weight || a.url.length - b.url.length);
    chosen.push(...list.slice(0, limitPerRole));
  }
  // Highest-value roles first, so the fetch budget is spent where it matters.
  const priority: PageRole[] = [
    "leadership",
    "returns",
    "warranty",
    "shipping",
    "locations",
    "about",
    "pricing",
    "collection",
    "terms",
    "privacy",
    "contact",
    "faq",
    "documentation",
  ];
  chosen.sort((a, b) => priority.indexOf(a.role) - priority.indexOf(b.role));
  return chosen;
}

/** Reads sitemap URLs out of a robots.txt body. */
export function sitemapsFromRobots(robotsBody: string): string[] {
  const out: string[] = [];
  for (const line of robotsBody.split(/\r?\n/)) {
    const match = line.match(/^\s*sitemap:\s*(\S+)/i);
    if (match) out.push(match[1]);
  }
  return out.slice(0, 5);
}

/** Notes which documented AI crawlers robots.txt mentions, and how. */
export function crawlerDirectives(robotsBody: string): { agent: string; disallowed: boolean }[] {
  const agents = ["GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "CCBot"];
  const lines = robotsBody.split(/\r?\n/);
  const found: { agent: string; disallowed: boolean }[] = [];

  for (const agent of agents) {
    let inBlock = false;
    let disallowed = false;
    let mentioned = false;
    for (const raw of lines) {
      const line = raw.trim();
      const ua = line.match(/^user-agent:\s*(.+)$/i);
      if (ua) {
        inBlock = ua[1].trim().toLowerCase() === agent.toLowerCase();
        if (inBlock) mentioned = true;
        continue;
      }
      if (!inBlock) continue;
      const dis = line.match(/^disallow:\s*(.*)$/i);
      if (dis && dis[1].trim() === "/") disallowed = true;
    }
    if (mentioned) found.push({ agent, disallowed });
  }
  return found;
}
