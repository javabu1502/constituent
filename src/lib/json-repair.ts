/**
 * Repairs the one way a model reply breaks JSON on a person's words: a double quote
 * inside a string value that was not escaped (the person typed "not covered", the
 * model copied it as it was). Walks the first JSON value in `text` and decides, for
 * each double quote inside a string, whether it closes the string (what follows is the
 * next key, a closing brace/bracket, or the end) or is part of the words (anything
 * else) and escapes the second kind. Raw line breaks inside a string are escaped too.
 * Returns null when the structure cannot be read, so the caller fails as it always did.
 */
export function repairInnerQuotes(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const s = text.slice(start);
  const stack: Array<'{' | '['> = [];
  let out = '';
  let i = 0;
  // In an object: true when the next string is a key.
  let expectKey = false;
  const nextNonWs = (from: number) => { let j = from; while (j < s.length && /\s/.test(s[j])) j++; return j; };
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"') {
      const isKey = stack[stack.length - 1] === '{' && expectKey;
      let j = i + 1;
      let str = '';
      let closed = false;
      while (j < s.length) {
        const c = s[j];
        if (c === '\\') { str += c + (s[j + 1] ?? ''); j += 2; continue; }
        if (c === '\n') { str += '\\n'; j++; continue; }
        if (c === '\r') { j++; continue; }
        if (c === '\t') { str += '\\t'; j++; continue; }
        if (c === '"') {
          const k = nextNonWs(j + 1);
          const n = s[k];
          let ends: boolean;
          if (isKey) ends = n === ':';
          else if (n === undefined) ends = true;
          else if (n === '}' || n === ']') {
            const m = nextNonWs(k + 1);
            // The outermost close may be followed by prose; an inner one by a comma or another close.
            ends = stack.length === 1 || m >= s.length || ',}]'.includes(s[m]);
          } else if (n === ',') {
            const m = nextNonWs(k + 1);
            const inObject = stack[stack.length - 1] === '{';
            if (inObject) ends = s[m] === '"' && /^"[A-Za-z_][\w-]*"\s*:/.test(s.slice(m, m + 80));
            else ends = s[m] === '"' || s[m] === '{' || s[m] === '[' || /[\d\-tfn]/.test(s[m] ?? '');
          } else {
            // A quote straight into the next key means a missing comma, not the person's words: ambiguous, so give up.
            if (!isKey && /^"[A-Za-z_][\w-]*"\s*:/.test(s.slice(k, k + 80))) return null;
            ends = false;
          }
          if (ends) { closed = true; break; }
          str += '\\"'; j++; continue;
        }
        str += c; j++;
      }
      if (!closed) return null;
      out += '"' + str + '"';
      i = j + 1;
      if (isKey) expectKey = false;
      continue;
    }
    if (ch === '{') { stack.push('{'); expectKey = true; }
    else if (ch === '[') { stack.push('['); }
    else if (ch === '}' || ch === ']') {
      if (stack.pop() !== (ch === '}' ? '{' : '[')) return null;
      out += ch; i++;
      if (stack.length === 0) return out;
      expectKey = false;
      continue;
    } else if (ch === ',' && stack[stack.length - 1] === '{') expectKey = true;
    out += ch; i++;
  }
  return null;
}
