/**
 * One letter through the real drafting route on a local server, as the
 * website sends it. Run by scripts/init.sh; exits 1 with the reason when the
 * letter does not come back whole.
 *
 * It proves the server has a working model key, accepts the bot-check token,
 * and that the writer keeps what the person said. It does not send anything
 * and writes nothing to the database.
 */
// Makes this file a module, so its names do not collide with other scripts in the type check.
export {};

const BASE = (process.env.SIM_BASE_URL || 'http://localhost:3123').replace(/\/$/, '');

const PERSON = 'The 6:15 bus from Fernley to Reno was cut in March. I clean rooms at a hotel and now I pay a coworker $40 a week for rides.';
// Words and figures of theirs a faithful letter still carries.
const MUST_KEEP = ['Fernley', '$40'];

async function main() {
  const started = Date.now();
  const res = await fetch(`${BASE}/api/generate-core-message`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.250.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify({
      issue: 'Public transit',
      ask: 'Restore the morning bus between Fernley and Reno',
      personalWhy: PERSON,
      city: 'Fernley',
      turnstileToken: 'test',
    }),
    signal: AbortSignal.timeout(130_000),
  });
  const text = await res.text();
  if (res.status === 403) fail(`the drafting route refused the bot-check token (403). The server was not started with the Turnstile test secret; stop it and run scripts/init.sh. Body: ${text.slice(0, 200)}`);
  if (!res.ok) fail(`the drafting route returned ${res.status}: ${text.slice(0, 300)}`);
  let d: { opening?: string; body?: string; ask?: string };
  try { d = JSON.parse(text); } catch { return fail(`the drafting route did not return JSON: ${text.slice(0, 200)}`); }
  const letter = [d.opening, d.body, d.ask].filter(Boolean).join('\n\n');
  if (!d.body || letter.split(/\s+/).length < 20) fail(`the letter came back too short to be a letter: ${JSON.stringify(d).slice(0, 300)}`);
  const lost = MUST_KEEP.filter((w) => !letter.includes(w));
  if (lost.length) fail(`the letter lost something the person said (${lost.join(', ')}):\n${letter}`);
  console.log(`smoke test passed in ${Math.round((Date.now() - started) / 1000)}s. The letter:\n`);
  console.log(letter);
}

function fail(reason: string): never {
  console.error(`SMOKE TEST FAILED: ${reason}`);
  process.exit(1);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
