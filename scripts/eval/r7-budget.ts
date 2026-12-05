/** Round 7: counts and caps every live model call in one shared log; refuses any request to another host (no database, no routes over the network). */
import * as fs from 'fs';
const LOG = process.env.EVAL_CALL_LOG || './eval-calls.jsonl';
const CAP = Number(process.env.EVAL_CALL_CAP || '400');
const SCRIPT = (process.argv[1] || '').split('/').pop() || 'unknown';
const count = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).length : 0);
let made = count();
let mine = 0;
/** Calls made by this process. */
export const callsMade = () => mine;
const real = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
  if (!url.startsWith('https://api.anthropic.com/')) throw new Error(`eval: request to ${url.slice(0, 60)} refused (model calls only)`);
  let body: { model?: string; max_tokens?: number } = {};
  try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* not JSON */ }
  made = count();
  if (made >= CAP) throw new Error(`eval: call budget spent (${made} of ${CAP})`);
  made++;
  mine++;
  fs.appendFileSync(LOG, JSON.stringify({ n: made, script: SCRIPT, side: process.env.WHICH || '', model: body.model, max_tokens: body.max_tokens, at: new Date().toISOString() }) + '\n');
  return real(input, init);
}) as typeof fetch;
