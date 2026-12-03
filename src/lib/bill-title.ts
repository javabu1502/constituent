const norm = (s: string) => s.toLowerCase().replace(/[\s.]+/g, '');

/**
 * A campaign title with its bill number in front, unless the title already
 * names the bill ("A.B. 201" and "AB201" both count as "AB 201").
 */
export function titleWithBill(billRef: string | null | undefined, title: string): string {
  const ref = (billRef ?? '').trim();
  if (!ref) return title;
  if (norm(title).includes(norm(ref))) return title;
  return `${ref}: ${title}`;
}
