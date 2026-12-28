import type { ReactNode } from "react";

interface MessageTextProps {
  text: string;
  role: "user" | "assistant";
}

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(INLINE_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) nodes.push(text.slice(lastIndex, index));
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      nodes.push(<strong key={`b-${index}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      nodes.push(
        <code key={`c-${index}`} className="msg-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else {
      nodes.push(token);
    }
    lastIndex = index + token.length;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

/**
 * Renders assistant answers with a tiny, dependency-free markdown subset
 * (headings, bullets, numbered lists, horizontal rules, bold, inline code).
 * Everything is rendered as React text nodes, never as raw HTML.
 */
export function MessageText({ text, role }: MessageTextProps) {
  if (role === "user") return <>{text}</>;

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let listType: "ul" | "ol" | null = null;
  let key = 0;

  function flushList() {
    if (!listItems.length || !listType) return;
    const items = listItems.map((item, index) => (
      <li key={`li-${index}`}>{renderInline(item)}</li>
    ));
    blocks.push(
      listType === "ul" ? (
        <ul key={`list-${key++}`} className="msg-list">
          {items}
        </ul>
      ) : (
        <ol key={`list-${key++}`} className="msg-list msg-list-ordered">
          {items}
        </ol>
      )
    );
    listItems = [];
    listType = null;
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushList();
      blocks.push(<hr key={`hr-${key++}`} className="msg-rule" />);
      continue;
    }
    const itemMatch = trimmed.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (itemMatch) {
      const type = /^\d+[.)]/.test(trimmed) ? "ol" : "ul";
      if (listType !== type) {
        flushList();
        listType = type;
      }
      listItems.push(itemMatch[1].trim());
      continue;
    }
    flushList();
    const headingMatch = trimmed.match(/^#{1,6}\s+(.*)$/);
    if (headingMatch) {
      blocks.push(
        <div key={`h-${key++}`} className="msg-heading">
          {renderInline(headingMatch[1])}
        </div>
      );
      continue;
    }
    blocks.push(
      <p key={`p-${key++}`} className="msg-paragraph">
        {renderInline(line)}
      </p>
    );
  }
  flushList();

  return <div className="msg-body">{blocks}</div>;
}
