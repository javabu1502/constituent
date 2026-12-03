/** The word for a count: "letter" for 1, "letters" otherwise. Pass `plural` when it is irregular. */
export function noun(n: number, singular: string, plural: string = `${singular}s`): string {
  return n === 1 ? singular : plural;
}

/** A count with its word: "1 letter", "2 letters", "1,200 people". */
export function counted(n: number, singular: string, plural?: string): string {
  return `${n.toLocaleString()} ${noun(n, singular, plural)}`;
}
