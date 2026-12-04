import { beforeEach, describe, expect, it } from 'vitest';
import { buildEnvelope } from '../envelope';
import { buildCwcXml } from '../cwc/xml';
import { cwcSendableProblems, containsConstituentPii } from '../cwc/content';
import { FIELD_LIMITS } from '../cwc/constants';
import { buildCampaignId } from '../cwc/campaign-id';
import { assessFederalJurisdiction } from '../compliance/jurisdiction';
import { noBillFederalSubject } from '../subject-line';
import type { Official } from '../types';
import type { CwcDelivery } from '../cwc/types';

// The subjects that can reach a federal office, generated from the real envelope builder and run through the real CWC validators.

beforeEach(() => {
  process.env.CWC_DELIVERY_AGENT = 'My Democracy LLC';
  process.env.CWC_HOUSE_DELIVERY_AGENT = 'MyDemocracy';
  process.env.CWC_ACK_EMAIL = 'ack@mydemocracy.app';
  process.env.CWC_CONTACT_NAME = 'Test Contact';
  process.env.CWC_CONTACT_EMAIL = 'contact@example.com';
  process.env.CWC_CONTACT_PHONE = '202-555-0142';
});

const SENDER = { name: 'Pat Doe', street: '123 Main Street' };
const constituent = { prefix: 'Ms.', firstName: 'Pat', lastName: 'Doe', address1: SENDER.street, city: 'Reno', state: 'NV', zip: '89501', email: 'pat@example.com' };

const official = (chamber: 'senate' | 'house', title = chamber === 'senate' ? 'Senator' : 'Representative', state = 'NV'): Official =>
  ({ id: 'o', name: 'Jane Smith', lastName: 'Smith', title, party: 'D', level: 'federal', chamber, state }) as unknown as Official;
const officials: Array<[string, Official]> = [['senate', official('senate')], ['house', official('house')], ['delegate', official('house', 'Delegate', 'DC')]];

const headlines = [
  'School bus funding',
  'Fix the sidewalks: fund repairs citywide',
  'Please support the school meals program and every child in every classroom across our whole state and country today and always, with enough funding for fresh food and trained staff in every kitchen',
  'Stop — the cuts – now',
  'Rent <b>relief</b> & "fairness" for tenants',
  'FIX THE ROADS NOW!!!',
  'Crédito fiscal por hijos 👶 y familias',
  'Line one\nLine two\u0000 with\u0007 control',
  'Pat Doe wants clean water',
  'Clean water for 123 Main Street',
  '   ',
  'x',
];
const cities = ['Reno', '', '   ', 'Winnemucca', 'A very long city name that goes on and on ' + 'x'.repeat(200)];
const frames: Array<{ label: string; coreSubject: string | null; personalSubject: string | null; coreSubjectDrafted: boolean }> = [
  { label: 'none', coreSubject: null, personalSubject: null, coreSubjectDrafted: false },
  { label: 'kept personal', coreSubject: 'Our high school has 2 counselors for 1,100 students', personalSubject: 'Our high school has 2 counselors for 1,100 students', coreSubjectDrafted: true },
  { label: 'untrue drafted', coreSubject: "Medicare left me with a $5,200 hearing aid bill I can't pay", personalSubject: null, coreSubjectDrafted: true },
  { label: 'personal with sender name', coreSubject: 'Pat Doe cannot afford rent', personalSubject: 'Pat Doe cannot afford rent', coreSubjectDrafted: true },
  { label: 'personal with street', coreSubject: 'The potholes at 123 Main Street', personalSubject: 'The potholes at 123 Main Street', coreSubjectDrafted: true },
  { label: 'personal with dash', coreSubject: 'Rent went up — again', personalSubject: 'Rent went up — again', coreSubjectDrafted: true },
  { label: 'personal too short', coreSubject: 'Rent', personalSubject: 'Rent', coreSubjectDrafted: true },
  { label: 'personal too long', coreSubject: 'x'.repeat(600), personalSubject: 'x'.repeat(600), coreSubjectDrafted: true },
  { label: 'personal with control', coreSubject: 'Rent went up\u0000 again', personalSubject: 'Rent went up\u0000 again', coreSubjectDrafted: true },
  { label: 'code-built old frame', coreSubject: 'From your constituent: School bus funding', personalSubject: null, coreSubjectDrafted: false },
];
const billCases: Array<[string | null, 'support' | 'oppose' | null, string | undefined]> = [
  [null, 'support', undefined], [null, 'oppose', undefined], [null, null, undefined],
  ['S. 1731', 'support', undefined], ['S. 1731', 'oppose', undefined], ['S. 1731', 'support', 'cosponsor'], ['S. 1731', null, undefined],
  ['H.R. 2718', 'support', undefined], ['H.R. 2718', 'oppose', undefined], ['H.R. 2718', 'support', 'cosponsor'],
];

function delivery(chamber: 'senate' | 'house', subject: string): CwcDelivery {
  return {
    chamber,
    officeCode: chamber === 'senate' ? 'SNV01' : 'HNV02',
    campaignId: buildCampaignId({ campaignRef: 'test-subjects', stance: 'pro' }),
    constituent,
    message: { subject, topics: ['Health'], constituentMessage: 'I am writing about this issue because it matters to my community.' },
  } as CwcDelivery;
}

describe('every subject that can reach a federal office passes the CWC rules', () => {
  it('generates and checks them all', () => {
    let checked = 0;
    const seen = new Set<string>();
    for (const [chamberName, off] of officials) {
      const chamber = chamberName === 'senate' ? 'senate' : 'house';
      for (const [billRef, verb, stageGoal] of billCases) for (const headline of headlines) for (const city of cities) for (const f of frames) {
        const msg = buildEnvelope('CORE TEXT', off, {
          committeeName: null, verb, billRef, stageGoal, headline, senderName: SENDER.name, senderStreet: SENDER.street, city, stateCode: 'NV', zip: '89501',
          signature: false, ...f,
        });
        const subject = msg.subject;
        const ctx = `${chamberName} | ${billRef} ${verb} ${stageGoal} | ${JSON.stringify(headline).slice(0, 40)} | city=${JSON.stringify(city).slice(0, 20)} | ${f.label} => ${JSON.stringify(subject).slice(0, 80)}`;
        // The rules as coded: length (FIELD_LIMITS), name or street (content.ts), the schema builder (xml.ts) with its PII pass.
        expect(subject.trim().length, ctx).toBeGreaterThanOrEqual(FIELD_LIMITS.subjectMin);
        expect(subject.length, ctx).toBeLessThanOrEqual(FIELD_LIMITS.subjectMax);
        expect(subject, ctx).not.toMatch(/[‒-―−]|\s-{1,2}\s|--/);
        expect(subject, ctx).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
        expect(subject, ctx).not.toMatch(/[<>]/);
        expect(containsConstituentPii(subject, constituent), ctx).toBe(false);
        const problems = cwcSendableProblems({ message: delivery(chamber, subject).message, billLevel: billRef ? 'federal' : 'none', constituent });
        expect(problems.filter((p) => /subject/i.test(p)), ctx).toEqual([]);
        const xml = buildCwcXml(delivery(chamber, subject));
        const wire = xml.match(/<Subject>([\s\S]*?)<\/Subject>/)![1];
        expect(wire.trim().length, ctx).toBeGreaterThan(0);
        // Nothing was redacted away: what the person is shown is what is delivered.
        expect(wire.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'), ctx).toBe(subject.trim());
        // The subject adds no state or local signal of its own: only a headline that already reads that way can trip the jurisdiction check.
        const outside = (subj: string) => assessFederalJurisdiction({ message: 'I am writing about this issue.', subject: subj }).outsideFederal;
        if (outside(subject)) expect(outside(headline), ctx).toBe(true);
        seen.add(subject);
        checked++;
      }
    }
    expect(checked).toBe(3 * billCases.length * headlines.length * cities.length * frames.length);
    expect(seen.size).toBeGreaterThan(30);
    console.info(`[federal subjects] ${checked} generated, ${seen.size} distinct, all pass`);
  }, 60_000);

  it('a kept personal subject that fails a rule is replaced by the code-built one', () => {
    const base = { committeeName: null, verb: null as null, billRef: null, stageGoal: undefined, headline: 'School bus funding', senderName: SENDER.name, senderStreet: SENDER.street, city: 'Reno', stateCode: 'NV', zip: '89501', signature: false, coreSubjectDrafted: true };
    const sen = official('senate');
    const ok = buildEnvelope('C', sen, { ...base, coreSubject: 'Our high school has 2 counselors', personalSubject: 'Our high school has 2 counselors' }).subject;
    expect(ok).toBe('Our high school has 2 counselors');
    // A dash is cleaned (as on main) and the line stays theirs.
    expect(buildEnvelope('C', sen, { ...base, coreSubject: 'Rent went up \u2014 again', personalSubject: 'Rent went up \u2014 again' }).subject).toBe('Rent went up, again');
    for (const bad of ['Pat Doe cannot afford rent', 'The potholes at 123 Main Street', 'x'.repeat(600)]) {
      expect(buildEnvelope('C', sen, { ...base, coreSubject: bad, personalSubject: bad }).subject).toBe('From your constituent in Reno: School bus funding');
    }
  });
});

describe('the code-built no-bill subject', () => {
  it('trims a long headline at a word boundary and drops the city when unknown', () => {
    const long = headlines[2];
    const s = noBillFederalSubject(long, 'Reno');
    expect(s.length).toBeLessThanOrEqual(100);
    expect(s.startsWith('From your constituent in Reno: ')).toBe(true);
    expect(long.startsWith(s.slice('From your constituent in Reno: '.length))).toBe(true);
    expect(long[s.length - 'From your constituent in Reno: '.length]).toBe(' ');
    expect(noBillFederalSubject('School bus funding', '')).toBe('From your constituent: School bus funding');
  });
  it('is unchanged from main for an ordinary headline and city', () => {
    expect(noBillFederalSubject('School bus funding', 'Reno')).toBe('From your constituent in Reno: School bus funding');
  });
});
