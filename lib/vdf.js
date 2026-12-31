'use strict';

/**
 * Minimal Valve KeyValues (VDF) parser.
 * Handles nested objects, quoted/unquoted tokens, backslash escapes,
 * // comments and platform conditional tags such as [!$PLATFORM].
 */
function parseVDF(input) {
  const text = String(input || '').replace(/^\uFEFF/, '');
  const tokens = [];
  let i = 0;
  const n = text.length;

  while (i < n) {
    const c = text[i];

    if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }

    if (c === '[') {
      // Conditional tag: [!$OSX] etc. Skip the whole bracket group.
      while (i < n && text[i] !== ']') i++;
      i++;
      continue;
    }

    if (c === '{' || c === '}') {
      tokens.push(c);
      i++;
      continue;
    }

    if (c === '"') {
      i++;
      let s = '';
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n) {
          const next = text[i + 1];
          if (next === 'n') s += '\n';
          else if (next === 't') s += '\t';
          else s += next;
          i += 2;
        } else {
          s += text[i];
          i++;
        }
      }
      i++; // closing quote
      tokens.push({ str: s });
      continue;
    }

    if (/\s/.test(c)) {
      i++;
      continue;
    }

    let j = i;
    while (j < n && !/[\s{}]/.test(text[j]) && !(text[j] === '/' && text[j + 1] === '/')) j++;
    tokens.push({ str: text.slice(i, j) });
    i = j;
  }

  let pos = 0;

  function parseObject() {
    const obj = {};
    while (pos < tokens.length) {
      const t = tokens[pos];
      if (t === '}') {
        pos++;
        break;
      }
      if (t === '{') {
        pos++;
        continue;
      }
      const key = t.str;
      pos++;
      if (pos >= tokens.length) break;
      const v = tokens[pos];
      if (v === '{') {
        pos++;
        obj[key] = parseObject();
      } else if (v === '}') {
        obj[key] = '';
      } else {
        obj[key] = v.str;
        pos++;
      }
    }
    return obj;
  }

  return parseObject();
}

module.exports = { parseVDF };
