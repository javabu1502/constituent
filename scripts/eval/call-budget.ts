/**
 * Counts and caps live model calls made by an eval script.
 *
 * Import this first. It wraps global fetch: every request to the Anthropic
 * API is counted, appended to the log file in EVAL_CALL_LOG (one JSON line
 * each: script, model, max_tokens), and refused once the total in that file
 * reaches EVAL_CALL_CAP. The log is shared, so several scripts run one after
 * another draw on one budget.
 *
 * EVAL_DRY=1 answers every model request with a canned reply and counts
 * nothing, to check that a script runs before spending anything.
 */
import * as fs from 'fs';

const LOG = process.env.EVAL_CALL_LOG || '';
const CAP = Number(process.env.EVAL_CALL_CAP || '0') || Infinity;
const DRY = process.env.EVAL_DRY === '1';
const SCRIPT = (process.argv[1] || '').split('/').pop() || 'unknown';

let made = LOG && fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).length : 0;
const startedAt = made;

export const callsMade = () => made;
export const callsThisRun = () => made - startedAt;
export const callsLeft = () => CAP - made;

const real = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
  if (!url.includes('api.anthropic.com')) return real(input, init);
  let body: { model?: string; max_tokens?: number; stream?: boolean } = {};
  try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* not JSON */ }
  if (DRY) {
    const text = 'What have you seen yourself?';
    if (body.stream) {
      const sse = `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } })}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n`;
      return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    return new Response(JSON.stringify({ content: [{ type: 'text', text }], usage: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (made >= CAP) throw new Error(`eval: call budget spent (${made} of ${CAP})`);
  made++;
  if (LOG) fs.appendFileSync(LOG, JSON.stringify({ n: made, script: SCRIPT, model: body.model, max_tokens: body.max_tokens }) + '\n');
  return real(input, init);
}) as typeof fetch;
