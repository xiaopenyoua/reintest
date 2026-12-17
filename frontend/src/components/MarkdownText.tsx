import type { ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

// GFM autolink literals swallow trailing full-width punctuation such as "）。"
// into the URL. Trim that punctuation (and anything after it) back out of the
// link so the href stays clickable and the punctuation stays normal text.
const TRAILING_PUNCTUATION = /[，。、；：！？）】」』》〉,.;:!?)\]}'"…]+$/u;
const URL_TERMINATORS = /[，。、；：！？）】」』》〉]/u;

function decodeHref(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function splitTrailingPunctuation(href: string): { href: string; trailing: string } {
  if (!/^https?:\/\//i.test(href)) return { href, trailing: "" };
  const decoded = decodeHref(href);
  const terminator = decoded.search(URL_TERMINATORS);
  let cut = terminator > 0 ? terminator : -1;
  if (cut < 0) {
    const match = decoded.match(TRAILING_PUNCTUATION);
    if (match?.index && match.index > 0) cut = match.index;
  }
  if (cut <= 0) return { href, trailing: "" };
  const cleaned = decoded.slice(0, cut);
  let encoded = cleaned;
  try {
    encoded = encodeURI(cleaned);
    new URL(encoded);
  } catch {
    return { href, trailing: "" };
  }
  return { href: encoded, trailing: decoded.slice(cut) };
}

function trimTrailingFromChildren(
  children: ReactNode,
  trailing: string,
): { children: ReactNode; removed: boolean } {
  if (!trailing) return { children, removed: false };
  if (typeof children === "string") {
    if (!children.endsWith(trailing)) return { children, removed: false };
    return { children: children.slice(0, -trailing.length), removed: true };
  }
  if (Array.isArray(children) && children.length) {
    const last = children[children.length - 1];
    if (typeof last === "string" && last.endsWith(trailing)) {
      const next = [...children];
      next[next.length - 1] = last.slice(0, -trailing.length);
      return { children: next, removed: true };
    }
  }
  return { children, removed: false };
}

export function MarkdownText({ text }: { text: string }) {
  return (
    <div className="markdown-body">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ node, href, children, ...props }) {
            void node;
            const rawHref = typeof href === "string" ? href : "";
            const { href: cleanHref, trailing } = splitTrailingPunctuation(rawHref);
            const trimmed = trimTrailingFromChildren(children, trailing);
            return (
              <>
                <a {...props} href={trailing ? cleanHref : href} target="_blank" rel="noreferrer">
                  {trimmed.children}
                </a>
                {trimmed.removed ? trailing : null}
              </>
            );
          },
          table({ node, ...props }) {
            void node;
            return (
              <div className="md-table-wrap">
                <table {...props} />
              </div>
            );
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
