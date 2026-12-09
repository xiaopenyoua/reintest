import { Agent as UndiciAgent, fetch as undiciFetch } from "undici";

const MAX_HTML_BYTES = 2_000_000;
const MAX_TEXT = 12_000;
const dispatcher = new UndiciAgent({ connect: { rejectUnauthorized: false } });

export interface WebPageLink {
  text: string;
  href: string;
}

export interface WebPageInfo {
  requestedUrl: string;
  url: string;
  status: number;
  title: string;
  h1: string[];
  headings: string[];
  links: WebPageLink[];
  languageLinks: WebPageLink[];
  navigationLinks: WebPageLink[];
  subpageLinks: WebPageLink[];
  textPreview: string;
  fetchedBytes: number;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code: string) => {
    if (code.startsWith("#x")) {
      return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    }
    if (code.startsWith("#")) {
      return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return new URL(withProtocol).toString();
}

function absoluteLink(href: string, base: string): string | null {
  if (!href || href.startsWith("#") || href.startsWith("javascript:") || href.startsWith("mailto:")) {
    return null;
  }
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

function uniqueLinks(links: WebPageLink[]): WebPageLink[] {
  const seen = new Set<string>();
  const out: WebPageLink[] = [];
  for (const link of links) {
    const key = `${link.href}\n${link.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(link);
  }
  return out;
}

export async function readWebPage(input: string): Promise<WebPageInfo> {
  const requestedUrl = normalizeUrl(input);
  const response = await undiciFetch(requestedUrl, {
    dispatcher,
    redirect: "follow",
    signal: AbortSignal.timeout(25_000),
    headers: {
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
    },
  });
  const finalUrl = response.url || requestedUrl;
  const contentType = response.headers.get("content-type") ?? "";
  if (!/text\/html|application\/xhtml|text\/plain/i.test(contentType)) {
    throw new Error(`不是 HTML 页面（${contentType || "unknown content type"}）`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const html = buffer.subarray(0, MAX_HTML_BYTES).toString("utf8");

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1] ?? "") : "";
  const h1 = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)]
    .map((match) => stripTags(match[1] ?? ""))
    .filter(Boolean)
    .slice(0, 10);
  const headings = [...html.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)]
    .map((match) => stripTags(match[2] ?? ""))
    .filter(Boolean)
    .slice(0, 40);

  const rawLinks: WebPageLink[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = match[1] ?? "";
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const href = absoluteLink(decodeEntities(hrefMatch[1] ?? ""), finalUrl);
    if (!href) continue;
    const text = stripTags(match[2] ?? "").slice(0, 120);
    rawLinks.push({ text, href });
  }
  const links = uniqueLinks(rawLinks).slice(0, 120);

  const base = new URL(finalUrl);
  const languageLinks = links
    .filter((link) => {
      const path = new URL(link.href).pathname.toLowerCase();
      return (
        /^(en|english|中文|中|zh|cn|日本語|language|语言)$/i.test(link.text.trim()) ||
        /\/(en|zh|cn)(\/|$)/i.test(path)
      );
    })
    .slice(0, 20);
  const navigationLinks = links
    .filter((link) => {
      try {
        return new URL(link.href).origin === base.origin && Boolean(link.text);
      } catch {
        return false;
      }
    })
    .slice(0, 40);
  const basePath = base.pathname.replace(/\/$/, "");
  const subpageLinks = links
    .filter((link) => {
      try {
        const target = new URL(link.href);
        return (
          target.origin === base.origin &&
          Boolean(link.text) &&
          (target.pathname.startsWith(basePath) || target.pathname === "/")
        );
      } catch {
        return false;
      }
    })
    .slice(0, 40);

  const visible = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const textPreview = decodeEntities(visible)
    .replace(/[ \t ]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_TEXT);

  return {
    requestedUrl,
    url: finalUrl,
    status: response.status,
    title,
    h1,
    headings,
    links,
    languageLinks,
    navigationLinks,
    subpageLinks,
    textPreview,
    fetchedBytes: buffer.length,
  };
}
