import { describe, it, expect } from 'vitest';
import { compareTables, englishWordsIn, type Table } from './helpers';
import { campaignPageCopy } from '../campaign-page';
import { contactSendCopy } from '../contact-send';
import { sendNotes } from '../send-notes';
import { extraCopy } from '../participate-extra';
import { participateCopy } from '../participate';
import { describeCwcOutcome, describeSendError } from '@/lib/cwc-client';
import { determineDeliveryMethod } from '@/lib/delivery';
import { signonConsentText } from '@/lib/signon';
import { closedNoticeContent } from '@/lib/closed-notice';
import { doneHeadline, summarizeDone } from '@/lib/send-flow';
import { deliveryStatusInfo, knownStatuses } from '@/lib/delivery-status';
import type { Official } from '@/lib/types';

describe('campaign page, bill journey, talking points, sign-on, shared widgets', () => {
  it('every English string has a Spanish one', () => {
    expect(compareTables(campaignPageCopy('en') as Table, campaignPageCopy('es') as Table, [
      'addrCityPh', // a sample city
      'addrZipPh', // a sample ZIP code
    ])).toEqual([]);
  });
  it('falls back to English for no language', () => {
    expect(campaignPageCopy(null)).toBe(campaignPageCopy('en'));
    expect(campaignPageCopy(undefined)).toBe(campaignPageCopy('en'));
  });
  it('keeps the English text the page had', () => {
    const c = campaignPageCopy('en');
    expect(c.journeyTitle('H.R. 22')).toBe('Where H.R. 22 stands');
    expect(c.journeyTitle(null)).toBe('Where the bill stands');
    expect(c.journeyTakeAction('Phase 2')).toBe('Phase 2: take action');
    expect(c.pointsTitleOrg('WECA')).toBe('Points WECA asked people to raise');
    expect(c.progressLetters(1)).toBe('1 person has written so far');
    expect(c.progressStories(12)).toBe('12 people have shared their story so far');
    expect(c.signedCount(3)).toBe('3 people have signed.');
    expect(c.adoptionIntro('Rosen')).toBe("Senator Rosen's office does not accept letters delivered by sites like this one. This letter opens in your email instead.");
    expect(c.logoAlt('WECA')).toBe('WECA logo');
    expect(c.logoAlt(null)).toBe('Organization logo');
  });
  it('speaks of a ballot measure as a measure in Spanish', () => {
    expect(campaignPageCopy('es').measure).toBe('Medida');
    expect(campaignPageCopy('es').bill).toBe('Proyecto');
  });
});

describe('review and send steps of the contact flow', () => {
  it('every English string has a Spanish one', () => {
    expect(compareTables(contactSendCopy('en') as Table, contactSendCopy('es') as Table, [
      'levelLocal', // the word is the same in both
    ])).toEqual([]);
  });
  it('has a Spanish line for every quality check the letter can fail', () => {
    const codes = ['empty', 'threat', 'ai_leak', 'placeholder', 'profanity', 'vote_threat', 'too_short', 'too_long', 'all_caps', 'exclamations', 'unsourced_claim', 'ai_cadence', 'invented_stat', 'no_ask'];
    const en = contactSendCopy('en').quality;
    const es = contactSendCopy('es').quality;
    for (const code of codes) {
      expect(en[code], code).toBeTruthy();
      expect(es[code], code).toBeTruthy();
    }
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });
  it('has the same number of phone tips in both languages', () => {
    expect(contactSendCopy('es').phoneTips.length).toBe(contactSendCopy('en').phoneTips.length);
  });
  it('keeps the English wording of the steps', () => {
    const c = contactSendCopy('en');
    expect(c.caseworkLead(true)).toBe("This sounds like a problem with a government agency. Your state legislator's office has staff who help with that.");
    expect(c.caseworkLead(false)).toBe('This sounds like a problem with a government agency. Offices in Congress have staff who help with that.');
    expect(c.youSendThis('Seth', 'Lee', 'Sen.', 'Doe')).toBe('You send this one yourself from your email. It goes to Seth Lee, who works for Sen. Doe.');
    expect(c.youSendThis('Seth', null, 'Rep.', 'Doe')).toBe('You send this one yourself from your email. It goes to Seth, who works for Rep. Doe.');
    expect(c.writingScripts(2)).toBe('Writing 2 scripts...');
    expect(c.writingLetters(1)).toBe('Writing 1 letter...');
    expect(c.reviewProgress(false, 2, 3)).toBe('Letter 2 of 3. Edit anything. Nothing is sent yet.');
    expect(c.lettersReady(3)).toBe('3 letters ready');
    expect(c.stepOf(2, 4)).toBe('Step 2 of 4');
    expect(c.stepLabels.address).toBe('Your Details');
    expect(c.suggestionPlaceholder).toBe('e.g., "I\'m not a gig worker, I\'m a teacher" or "Make it shorter"');
  });
});

describe('notes on a send card', () => {
  it('every English string has a Spanish one', () => {
    expect(compareTables(sendNotes('en') as Table, sendNotes('es') as Table)).toEqual([]);
  });
  it('English output is what the code printed before', () => {
    expect(describeCwcOutcome(undefined).note).toBe('We could not deliver this letter. Press Open in my email below to send it yourself.');
    expect(describeSendError('CAPTCHA verification failed').note).toMatch(/^We could not confirm you are a person\./);
    expect(describeSendError('You already contacted this official on Monday. Please wait before sending another message to the same representative.').note)
      .toBe('You already contacted this official on Monday. Offices count one letter per person each week, so a second one now would not add anything.');
  });
  it('Spanish output has no English in it', () => {
    const notes = [
      describeCwcOutcome(undefined, 'es'),
      describeCwcOutcome({ ok: false }, 'es'),
      describeCwcOutcome({ ok: true, cwc: { status: 'queued' } }, 'es'),
      describeCwcOutcome({ ok: true, cwc: { status: 'held' } }, 'es'),
      describeCwcOutcome({ ok: true, cwc: { status: 'blocked' } }, 'es'),
      describeCwcOutcome({ ok: true, cwc: { status: 'skipped', reason: 'advocate name has no last name' } }, 'es'),
      describeSendError('CAPTCHA verification failed', 'es'),
      describeSendError('cwc.subject: String must contain at least 6 character(s)', 'es'),
      describeSendError('Too many requests', 'es'),
      describeSendError('You already contacted this official on Monday. Please wait before sending another message.', 'es'),
    ];
    for (const n of notes) expect(englishWordsIn(n.note), n.note).toEqual([]);
    expect(notes[9].state).toBe('cooldown');
  });
  it('the delivery notes follow the language', () => {
    const official = { id: 'x', name: 'Jane Doe', level: 'federal', email: 'a@b.gov', stafferFirstName: 'Seth' } as unknown as Official;
    const en = determineDeliveryMethod(official, 'email');
    const es = determineDeliveryMethod(official, 'email', undefined, 'es');
    expect(en.note).toBe("Members of Congress don't publish direct email addresses. Their staff receive constituent messages, log each one, and report the tallies to the member. Your message goes to Seth so it is counted.");
    expect(englishWordsIn(es.note ?? '')).toEqual([]);
    for (const o of [
      { id: 'a', name: 'A B', website: 'https://x.gov' },
      { id: 'b', name: 'A B' },
      { id: 'c', name: 'A B', contactForm: 'https://x.gov/c' },
    ] as unknown as Official[]) {
      expect(englishWordsIn(determineDeliveryMethod(o, 'email', undefined, 'es').note ?? '')).toEqual([]);
      expect(determineDeliveryMethod(o, 'email', new Set(['c']), 'es').note ?? '').not.toMatch(/unavailable/);
    }
  });
});

describe('shared extra copy for the send card', () => {
  it('every English string has a Spanish one', () => {
    expect(compareTables(extraCopy.en as unknown as Table, extraCopy.es as unknown as Table)).toEqual([]);
  });
});

describe('participate copy, the parts the review, send and done screens show', () => {
  it('every English string has a Spanish one', () => {
    expect(compareTables(participateCopy('en') as unknown as Table, participateCopy('es') as unknown as Table, [
      'doneLabelled()', 'doneLabelled(1)', // just "name: label.", no words of its own
      'doneNotDelivered()', 'doneNotDelivered(1)',
    ])).toEqual([]);
  });
  it('uses usted, never the informal second person', () => {
    const all = [participateCopy('es'), extraCopy.es, contactSendCopy('es'), campaignPageCopy('es')]
      .flatMap((t) => leavesOf(t as Table));
    for (const text of all) expect(text, text).not.toMatch(/\b(tú|tu|tus|ti|contigo|eres|puedes|quieres|tienes|necesitas|debes|sabes)\b/i);
  });
  it('states in Spanish who presses send', () => {
    const es = participateCopy('es');
    expect(es.groupDeliveredHeading).toMatch(/entregamos/);
    expect(es.groupSelfHeading).toMatch(/Usted envía/);
    expect(es.groupSelfHeading).toMatch(/su correo/);
  });
});

function leavesOf(t: Table): string[] {
  const out: string[] = [];
  for (const v of Object.values(t)) {
    if (typeof v === 'string') out.push(v);
    else if (typeof v === 'function') out.push(String((v as (...a: unknown[]) => unknown)('Zz', 'Zz', 'Zz')));
    else if (Array.isArray(v)) out.push(...v.map(String));
    else if (v && typeof v === 'object') out.push(...leavesOf(v as Table));
  }
  return out;
}

describe('the done screen in Spanish', () => {
  const o = (id: string) => ({ id, name: `Pat ${id}`, title: 'Senator', level: 'federal' as const, chamber: 'senate' as const });
  it('the headline is Spanish in every branch', () => {
    const es = participateCopy('es');
    const none = summarizeDone([o('a'), o('b')], {}, es);
    const some = summarizeDone([o('a'), o('b')], { a: 'cwc_delivered' }, es);
    const ours = summarizeDone([o('a')], { a: 'cwc_delivered' }, es);
    const mail = summarizeDone([o('a')], { a: 'email_opened' }, es);
    for (const text of [
      doneHeadline(none, es),
      doneHeadline(some, es),
      doneHeadline(ours, es),
      doneHeadline(mail, es),
      doneHeadline(mail, es, true),
      ...[none, some, ours, mail].flatMap((s) => s.lines.map((l) => l.text.replace(/Senator|Sen\./g, ''))),
    ]) {
      expect(englishWordsIn(text), text).toEqual([]);
    }
    expect(doneHeadline(ours, es)).toBe('Enviado');
    expect(doneHeadline(ours, participateCopy('en'))).toBe('Sent');
  });
  it('a held or undelivered letter reads in Spanish', () => {
    const es = participateCopy('es');
    const held = summarizeDone([o('a')], { a: 'cwc_held' }, es).lines[0].text;
    const failed = summarizeDone([o('a')], { a: 'cwc_failed' }, es).lines[0].text;
    expect(englishWordsIn(held)).toEqual([]);
    expect(englishWordsIn(failed)).toEqual([]);
  });
  it('every status that reaches the done lines has a Spanish label', () => {
    const es = participateCopy('es');
    const en = participateCopy('en');
    for (const status of knownStatuses()) {
      const outcome = deliveryStatusInfo(status).outcome;
      if (outcome !== 'in_flight' && outcome !== 'not_delivered') continue;
      expect(es.statusLabel(status), status).not.toBe(en.statusLabel(status));
      expect(englishWordsIn(es.statusLabel(status)), status).toEqual([]);
    }
  });
});

describe('closed-campaign notices in Spanish', () => {
  it('every recorded outcome has a Spanish sentence', () => {
    const en = participateCopy('en');
    const es = participateCopy('es');
    for (const outcome of ['passed', 'failed', 'died_committee', 'vetoed', 'withdrawn']) {
      for (const ballot of [false, true]) {
        const e = en.closedOutcome(outcome, ballot);
        const s = es.closedOutcome(outcome, ballot);
        expect(s, `${outcome} ${ballot}`).not.toBe('');
        expect(s).not.toBe(e);
        expect(englishWordsIn(s)).toEqual([]);
      }
    }
  });
  it('the notice has no English in either kind of campaign', () => {
    for (const isStory of [true, false]) {
      const n = closedNoticeContent({ language: 'es', isStory, isOfficial: false, outcome: 'passed', outcomeNote: null, billRef: null, billLevel: null, billCongress: null });
      for (const text of [n.heading, n.body, n.outcomeHeading, n.outcomeLine, n.statement]) expect(englishWordsIn(text), text).toEqual([]);
    }
  });
});

describe('sign-on consent', () => {
  it('English is the sentence it always was', () => {
    expect(signonConsentText('WECA')).toBe('Your name and address go to your lawmakers with this letter, and to WECA.');
    expect(signonConsentText(null)).toBe('Your name and address go to your lawmakers with this letter, and to the organization running this letter.');
  });
  it('Spanish carries no English', () => {
    expect(englishWordsIn(signonConsentText(null, 'es'))).toEqual([]);
    expect(signonConsentText('WECA', 'es')).toContain('WECA');
  });
});
