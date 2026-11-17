// shortcut: common named whitespace/punctuation only; use a full decoder if sources need other named entities.
const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  tab: "\t", newline: "\n", ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009",
  colon: ":", semi: ";", comma: ",", period: ".", sol: "/", bsol: "\\",
  num: "#", equals: "=", lpar: "(", rpar: ")", hyphen: "\u2010",
  ndash: "\u2013", mdash: "\u2014", lsquo: "\u2018", rsquo: "\u2019",
  ldquo: "\u201c", rdquo: "\u201d", hellip: "\u2026",
};

function decodeEntities(text) {
  return text.replace(/&#(x[0-9a-f]+|[0-9]+);?|&([a-z]+);/gi, (entity, numeric, named) => {
    if (named) return Object.hasOwn(ENTITIES, named.toLowerCase()) ? ENTITIES[named.toLowerCase()] : entity;
    const point = numeric[0].toLowerCase() === "x" ? parseInt(numeric.slice(1), 16) : Number(numeric);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : "\ufffd";
  });
}

// Block-level boundaries stay separate lines so a heading, list item, row or paragraph is never
// flattened into a neighbouring one. Table cells are tab-separated so row/column adjacency survives.
const BLOCKS = new Set(["p", "div", "section", "article", "header", "footer", "main", "nav", "aside",
  "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody",
  "tfoot", "tr", "caption", "blockquote", "pre", "figure", "figcaption", "form", "fieldset",
  "legend", "details", "summary", "address", "hr", "br"]);
const CELLS = new Set(["td", "th"]);

function separator(tag) {
  const name = /^<\/?([a-z0-9]+)/i.exec(tag)?.[1]?.toLowerCase();
  // One separator per cell boundary: the closing tag emits it, so a row never starts with a tab.
  if (CELLS.has(name)) return tag.startsWith("</") ? "\t" : "";
  return BLOCKS.has(name) ? "\n" : null;
}

// Attribute values may legally contain `>`, so every pattern that skips attributes must parse quoted
// values. `[^>]*` truncates `<p title="dose > 5">` and leaves attribute debris as evidence text.
const ATTRS = `(?:\\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?`;
const OPEN = `[a-z][a-z0-9:-]*`;
const HIDDEN = new RegExp(`<(script|style|title|textarea|noscript|template|iframe|nav)\\b${ATTRS}>[\\s\\S]*?(?:<\\/\\1\\s*>|$)`, "gi");
const BLOCK_TAG = new RegExp(`<\\/?(?:p|div|section|article|header|footer|main|nav|aside|h[1-6]|ul|ol|li|dl|dt|dd|table|thead|tbody|tfoot|tr|td|th|caption|blockquote|pre|figure|figcaption|form|fieldset|legend|details|summary|address|hr|br)\\b${ATTRS}>`, "gi");
const TAG = new RegExp(`<\\/?${OPEN}${ATTRS}\\s*\\/?>|<![a-z][^>]*>`, "gi");
const ELEMENT = new RegExp(`<(${OPEN})(${ATTRS})(\\/?)>`, "gi");
const SAME_TAG = (name) => new RegExp(`<\\/?${name}\\b${ATTRS}\\/?>`, "gi");
const HAS_HIDDEN = /(?:^|\s)hidden(?=[\s=\/>]|$)/i;
// Void and self-closing elements have no content to remove; scanning for their close tag would
// otherwise delete the rest of the document.
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

// A `hidden` element is not shown to readers, so its text is never evidence. Removing it is
// depth-aware: a nested same-name element must not leave hidden text behind as a quote candidate.
function stripHidden(html) {
  const ranges = [];
  ELEMENT.lastIndex = 0;
  let match;
  while ((match = ELEMENT.exec(html))) {
    if (match[3] || VOID.has(match[1].toLowerCase()) || !HAS_HIDDEN.test(match[2])) continue;
    const start = match.index;
    if (ranges.some(([from, to]) => start >= from && start < to)) continue;
    const close = SAME_TAG(match[1]);
    close.lastIndex = match.index + match[0].length;
    let depth = 1;
    let end = html.length;
    while (depth > 0) {
      const tag = close.exec(html);
      if (!tag) break;
      if (tag[0].startsWith("</")) depth -= 1; else if (!tag[0].endsWith("/>")) depth += 1;
      end = tag.index + tag[0].length;
    }
    ranges.push([start, end]);
  }
  let out = html;
  for (const [from, to] of ranges.sort((a, b) => b[0] - a[0])) out = `${out.slice(0, from)} ${out.slice(to)}`;
  return out;
}

// Remove non-evidence blocks, including a malformed block that runs to end of input.
export function htmlText(html) {
  // Decode only after stripping: quoted, encoded tags are evidence, not markup.
  return decodeEntities(stripHidden(html).replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(HIDDEN, " ")
    .replace(BLOCK_TAG, (tag) => separator(tag) ?? " ")
    .replace(TAG, " "));
}

// Deterministic catalogue measurement: how much of the page's text is link labels. A navigation or
// index page is discovery input, not evidence, so the collector can refuse it without guessing.
export function linkTextChars(html) {
  let total = 0;
  for (const match of html.matchAll(new RegExp(`<a\\b${ATTRS}>([\\s\\S]*?)<\\/a\\s*>`, "gi"))) {
    total += htmlText(match[1]).replace(/\s+/g, " ").trim().length;
  }
  return total;
}
