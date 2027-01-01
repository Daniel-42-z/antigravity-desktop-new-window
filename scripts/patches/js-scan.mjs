function skipQuotedString(source, startIndex, quoteChar) {
  let i = startIndex + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quoteChar) {
      return i + 1;
    }
    i += 1;
  }
  return source.length;
}

function skipLineComment(source, startIndex) {
  const newlineIdx = source.indexOf("\n", startIndex + 2);
  return newlineIdx === -1 ? source.length : newlineIdx + 1;
}

function skipBlockComment(source, startIndex) {
  const endIdx = source.indexOf("*/", startIndex + 2);
  return endIdx === -1 ? source.length : endIdx + 2;
}

function skipTemplateLiteral(source, startIndex) {
  let i = startIndex + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") {
      return i + 1;
    }
    if (ch === "$" && source[i + 1] === "{") {
      const closeIdx = findMatchingDelimiter(source, i + 1, "{", "}");
      if (closeIdx === -1) {
        return source.length;
      }
      i = closeIdx + 1;
      continue;
    }
    i += 1;
  }
  return source.length;
}

/**
 * Find the matching closing delimiter for `openChar` at `openIndex`,
 * skipping JS string literals, template literals (including nested `${...}`),
 * and line/block comments.
 * Returns the index of the matching `closeChar`, or -1 if not found.
 */
export function findMatchingDelimiter(source, openIndex, openChar, closeChar) {
  if (source[openIndex] !== openChar) {
    return -1;
  }

  let depth = 0;
  let i = openIndex;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "'" || ch === '"') {
      i = skipQuotedString(source, i, ch);
      continue;
    }
    if (ch === "`") {
      i = skipTemplateLiteral(source, i);
      continue;
    }
    if (ch === "/" && next === "/") {
      i = skipLineComment(source, i);
      continue;
    }
    if (ch === "/" && next === "*") {
      i = skipBlockComment(source, i);
      continue;
    }

    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
    i += 1;
  }

  return -1;
}

/**
 * Extract top-level `{ ... }` object spans from an array literal body,
 * skipping strings, template literals, and comments.
 * Returns an array of `{ start, end, text }` where `end` is inclusive (index of `}`).
 */
export function splitTopLevelObjects(arrayBody) {
  const objects = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = 0;

  while (i < arrayBody.length) {
    const ch = arrayBody[i];
    const next = arrayBody[i + 1];

    if (ch === "'" || ch === '"') {
      i = skipQuotedString(arrayBody, i, ch);
      continue;
    }
    if (ch === "`") {
      i = skipTemplateLiteral(arrayBody, i);
      continue;
    }
    if (ch === "/" && next === "/") {
      i = skipLineComment(arrayBody, i);
      continue;
    }
    if (ch === "/" && next === "*") {
      i = skipBlockComment(arrayBody, i);
      continue;
    }

    if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && ch === "{") {
      const closeIdx = findMatchingDelimiter(arrayBody, i, "{", "}");
      if (closeIdx === -1) {
        break;
      }
      objects.push({
        start: i,
        end: closeIdx,
        text: arrayBody.slice(i, closeIdx + 1),
      });
      i = closeIdx + 1;
      continue;
    }

    if (ch === "{") braceDepth += 1;
    else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === "(") parenDepth += 1;
    else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);

    i += 1;
  }

  return objects;
}

/**
 * Advance past whitespace and JS comments starting at `startIndex`.
 */
export function skipTrivia(source, startIndex) {
  let i = startIndex;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      i = skipLineComment(source, i);
      continue;
    }
    if (ch === "/" && next === "*") {
      i = skipBlockComment(source, i);
      continue;
    }
    break;
  }
  return i;
}
