/**
 * Reads the reply of the letter-drafting routes. A platform timeout or crash answers with an HTML page (status 502/504), which is
 * not JSON; that is an ordinary failed draft, with the usual message, never a parse error shown to the person.
 */
export interface DraftReply {
  /** The parsed body (an empty object when the body was not JSON). */
  data: { [key: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** True when the reply was a 2xx with a drafted body. */
  ok: boolean;
  /** The server's own error text, when it sent one. */
  error: string | null;
}

export async function readDraftReply(res: Pick<Response, 'ok' | 'json'>): Promise<DraftReply> {
  let data: DraftReply['data'] = {};
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') data = parsed as DraftReply['data'];
  } catch {
    // not JSON: leave data empty
  }
  return { data, ok: res.ok && typeof data.body === 'string' && data.body !== '', error: typeof data.error === 'string' && data.error ? data.error : null };
}
