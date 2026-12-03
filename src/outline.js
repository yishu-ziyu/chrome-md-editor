// Pure Markdown heading extraction and active-section lookup for the sidebar outline.

function stripInlineMarkdown(raw) {
  return String(raw || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .trim();
}

/**
 * Extract ATX headings (# ~ ######) from Markdown source while ignoring
 * lines inside fenced code blocks (``` or ~~~).
 *
 * @param {string} markdown
 * @returns {Array<{ level: number, text: string, line: number, from: number, index: number }>}
 */
export function extractHeadings(markdown) {
  const source = String(markdown || '');
  const lines = source.split('\n');
  const headings = [];

  let activeFenceChar = null;
  let activeFenceLen = 0;
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const lineText = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const trimmed = lineText.trimStart();

    if (activeFenceChar) {
      const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
      if (
        closeMatch &&
        closeMatch[1][0] === activeFenceChar &&
        closeMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      offset += rawLine.length + 1;
      continue;
    }

    const openMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (openMatch) {
      activeFenceChar = openMatch[1][0];
      activeFenceLen = openMatch[1].length;
      offset += rawLine.length + 1;
      continue;
    }

    const headingMatch = lineText.match(/^\s{0,3}(#{1,6})[ \t]+(.+?)\s*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const withoutTrailingHashes = headingMatch[2].replace(/[ \t]+#+[ \t]*$/, '').trim();
      const text = stripInlineMarkdown(withoutTrailingHashes) || withoutTrailingHashes;
      if (text) {
        headings.push({
          level,
          text,
          line: i + 1,
          from: offset,
          index: headings.length,
        });
      }
    }

    offset += rawLine.length + 1;
  }

  return headings;
}

/**
 * Return the index of the heading active at a 1-based editor line number,
 * or -1 when the cursor is before the first heading.
 */
export function findActiveHeadingIndex(headings, activeLine) {
  if (!Array.isArray(headings) || headings.length === 0) return -1;
  const line = Number(activeLine) || 1;
  let active = -1;
  for (let i = 0; i < headings.length; i++) {
    if (headings[i].line <= line) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}
