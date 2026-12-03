/**
 * Live check of the campaign topic phrase and the greeting it produces.
 *
 * Calls the real model with ten hard-coded campaigns and prints the phrase
 * and the full greeting for each. Read-only: nothing touches the database.
 *
 *   npx tsx scripts/eval/campaign-topic-live.ts
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local if not already set).
 */
import * as fs from 'fs';
import {
  CAMPAIGN_TOPIC_MODEL,
  TOPIC_SYSTEM_PROMPT,
  generateCampaignTopic,
  type CampaignTopicInput,
} from '../../src/lib/campaign-topic';
import { participateCopy } from '../../src/lib/copy/participate';

function apiKey(): string {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  const m = fs.readFileSync('.env.local', 'utf8').match(/^ANTHROPIC_API_KEY=["']?([^"'\n]+)/m);
  if (!m?.[1]) throw new Error('ANTHROPIC_API_KEY not set and not in .env.local');
  return m[1].trim();
}

const SAMPLES: Array<[string, CampaignTopicInput]> = [
  ['state bill to pass', { id: 's1', headline: 'Pass AB 156: Breakfast for Every Nevada Student', description: 'AB 156 would let every public school student in Nevada eat breakfast at school at no cost to their family.', bill_title: 'AB 156 Provides for free breakfast for pupils', issue_area: 'education', issue_subtopic: 'school meals', ask: 'Vote yes on AB 156', language: 'en' }],
  ['bill to oppose', { id: 's2', headline: 'Stop SB 220: Cuts to Medicaid Home Care', description: 'SB 220 would cap the weekly hours of in-home care that Medicaid pays for, which families say would push people into nursing homes.', bill_title: 'SB 220 Limits personal care service hours', issue_area: 'health', issue_subtopic: 'Medicaid', ask: 'Vote no on SB 220', language: 'en' }],
  ['federal bill', { id: 's3', headline: 'Cosponsor the Child Tax Credit Expansion Act', description: 'H.R. 1234 raises the Child Tax Credit and makes it fully refundable so families with low incomes receive the full amount.', bill_title: 'American Families Tax Relief Act', issue_area: 'economy', issue_subtopic: 'tax credits', ask: 'Cosponsor H.R. 1234', language: 'en' }],
  ['ballot question', { id: 's4', headline: 'Vote on Question 3: Open Primaries', description: 'Question 3 would put all candidates on one primary ballot and send the top five to the general election, whatever their party.', issue_area: 'elections', issue_subtopic: 'primary elections', ask: 'Take a position on Question 3', language: 'en' }],
  ['yes/no weigh-in', { id: 's5', headline: 'Should Nevada require schools to ban cell phones during class?', description: 'A bill before the Legislature would require every public school to keep student phones locked away during instruction.', issue_area: 'education', issue_subtopic: 'school policy', language: 'en' }],
  ['local rezoning', { id: 's6', headline: 'Should Reno rezone 156 acres in the North Valleys for industrial use?', description: 'A Master Plan Amendment and Zoning Map Amendment on the Peavine Peak Trails Business Park application.', issue_area: 'housing', issue_subtopic: 'zoning', language: 'en' }],
  ['budget item', { id: 's7', headline: 'Fund the Washoe County Library Summer Reading Program', description: 'The county budget for next year cuts the library summer reading program. Families ask the commission to restore its funding.', issue_area: 'education', issue_subtopic: 'county budget', ask: 'Restore funding in the FY27 budget', language: 'en' }],
  ['Spanish campaign', { id: 's8', headline: 'Apoye el crédito fiscal por cuidado infantil en Nevada', description: 'Este proyecto de ley daría a las familias de bajos ingresos un crédito fiscal para pagar el cuidado de sus hijos pequeños mientras trabajan.', issue_area: 'child care', issue_subtopic: 'costos de cuidado infantil', ask: 'Vote a favor del proyecto', language: 'es' }],
  ['vague headline', { id: 's9', headline: 'Make Your Voice Heard', description: 'Tell your officials what matters to you this session.', issue_area: 'general', language: 'en' }],
  ['sign-on letter', { id: 's10', headline: 'Sign On: Keep Early Intervention Services Funded', description: 'A joint letter from Nevada child care providers and pediatricians asking lawmakers to maintain funding for early intervention services for infants and toddlers with developmental delays.', issue_area: 'children', issue_subtopic: 'early intervention', ask: 'Sign the joint letter', language: 'en' }],
];

async function main() {
  const key = apiKey();
  const call = async (system: string, user: string, signal: AbortSignal) => {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: CAMPAIGN_TOPIC_MODEL, max_tokens: 100, temperature: 0, system, messages: [{ role: 'user', content: user }] }),
    });
    if (!r.ok) throw new Error(`API ${r.status}`);
    const d = await r.json();
    return (d.content ?? []).map((b: { text?: string }) => b.text ?? '').join('');
  };
  void TOPIC_SYSTEM_PROMPT;
  for (const [label, c] of SAMPLES) {
    const topic = await generateCampaignTopic(c, call, 10000);
    const greeting = participateCopy(c.language).guideGreeting(topic).split('\n\n').pop();
    console.log(`${label}\n  topic:    ${topic}\n  greeting: ${greeting}\n`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
