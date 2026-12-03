/**
 * Fit a sentence or two into a length limit without cutting a word. Text
 * under the limit is returned whole. Longer text is cut at the last sentence
 * end inside the limit; when there is none, the result is null so the caller
 * shows nothing instead of a fragment.
 */
export function clipAtSentence(text: string | null | undefined, max = 240): string | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  if (t.length <= max) return t;
  const window = t.slice(0, max + 1);
  let end = -1;
  const re = /[.!?]["')”’]?(?=\s|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(window))) {
    if (m.index + m[0].length <= max) end = m.index + m[0].length;
  }
  return end > 0 ? t.slice(0, end).trim() : null;
}
