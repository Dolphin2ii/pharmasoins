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

// Remove non-evidence blocks, including a malformed block that runs to end of input.
export function htmlText(html) {
  // Decode only after stripping: quoted, encoded tags are evidence, not markup.
  return decodeEntities(html.replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style|title|textarea|noscript|template|iframe)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<\/?[a-z][a-z0-9:-]*(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?>|<![a-z][^>]*>/gi, " "));
}
