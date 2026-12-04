import { describe, it, expect } from 'vitest';
import {
  sendGroupFor,
  groupOfficials,
  officialDisplayName,
  selfSendWalkthrough,
  doneKindFor,
  doneLineFor,
  summarizeDone,
  doneHeadline,
  placeholderRange,
  hasStarterPlaceholder,
  STARTER_PLACEHOLDER_EN,
  STARTER_PLACEHOLDER_ES,
} from '../send-flow';
import { participateCopy } from '../copy/participate';
import { knownStatuses, deliveryStatusInfo } from '../delivery-status';
import type { Official } from '@/lib/types';

const official = (o: Partial<Official> & { id: string; name: string }): Official => ({
  title: 'State Senator', level: 'state', party: 'Democratic', state: 'NV', ...o,
});

const senator = official({ id: 'S1', name: 'Jacky Rosen', title: 'U.S. Senator', level: 'federal', chamber: 'senate' });
const senatorNoRoute = official({ id: 'S2', name: 'Pat Example', title: 'U.S. Senator', level: 'federal', chamber: 'senate' });
const rep = official({ id: 'H1', name: 'Mark Amodei', title: 'U.S. Representative', level: 'federal', chamber: 'house' });
const assembly = official({ id: 'A1', name: 'Jane Doe', title: 'Assemblymember', chamber: 'lower' });
const stateSen = official({ id: 'A2', name: 'Sam Roe', title: 'State Senator', chamber: 'upper' });

const en = participateCopy('en');
const es = participateCopy('es');

describe('sendGroupFor: channel decides the group, level does not', () => {
  it('our delivery channels go in the delivered group', () => {
    expect(sendGroupFor({ channel: 'cwc' })).toBe('delivered');
    expect(sendGroupFor({ channel: 'webform' })).toBe('delivered');
  });
  it('no channel means the person sends it', () => {
    expect(sendGroupFor({ channel: null })).toBe('self');
    expect(sendGroupFor({ channel: undefined })).toBe('self');
  });
  it('a failed hand-off falls back to the person', () => {
    expect(sendGroupFor({ channel: 'cwc', cardState: 'failed' })).toBe('self');
  });
  it('sent, held, blocked and cooldown stay with us', () => {
    for (const cardState of ['sent', 'held', 'blocked', 'cooldown', 'sending', 'idle'] as const) {
      expect(sendGroupFor({ channel: 'cwc', cardState })).toBe('delivered');
    }
  });
  it('an office still being checked waits in the delivered group', () => {
    expect(sendGroupFor({ channel: null, undecided: true })).toBe('delivered');
  });
  it('a senator with no automated route groups with the state legislators', () => {
    const channels: Record<string, 'cwc' | null> = { S1: 'cwc', S2: null, H1: 'cwc', A1: null };
    const g = groupOfficials([senator, senatorNoRoute, rep, assembly], (o) => sendGroupFor({ channel: channels[o.id] }));
    expect(g.delivered.map((o) => o.id)).toEqual(['S1', 'H1']);
    expect(g.self.map((o) => o.id)).toEqual(['S2', 'A1']);
  });
});

describe('officialDisplayName', () => {
  it('names each kind of office', () => {
    expect(officialDisplayName(senator)).toBe('Sen. Jacky Rosen');
    expect(officialDisplayName(rep)).toBe('Rep. Mark Amodei');
    expect(officialDisplayName(assembly)).toBe('Assemblymember Jane Doe');
    expect(officialDisplayName(stateSen)).toBe('Senator Sam Roe');
  });
  it('drops a title it cannot shorten', () => {
    expect(officialDisplayName(official({ id: 'L1', name: 'Lee Poe', title: 'Seattle City Board Position 3', level: 'local' }))).toBe('Lee Poe');
  });
});

describe('selfSendWalkthrough', () => {
  it('waits until the delivered group is sent', () => {
    expect(selfSendWalkthrough([senator], [assembly, stateSen], {})).toBeNull();
    expect(selfSendWalkthrough([senator], [assembly, stateSen], { S1: 'cwc_submitted' })).not.toBeNull();
  });
  it('a blocked or cooldown card does not hold it up', () => {
    expect(selfSendWalkthrough([senator], [assembly], {}, { S1: 'blocked' })).not.toBeNull();
    expect(selfSendWalkthrough([senator], [assembly], {}, { S1: 'cooldown' })).not.toBeNull();
    expect(selfSendWalkthrough([senator], [assembly], {}, { S1: 'idle' })).toBeNull();
  });
  it('shows at once when nothing is delivered by us', () => {
    const w = selfSendWalkthrough([], [assembly, stateSen], {});
    expect(w).toEqual({ total: 2, opened: 0, position: 1, next: { id: 'A1', name: 'Assemblymember Jane Doe' } });
    expect(en.walkthrough(w!.total, w!.position, w!.next!.name)).toBe('2 to send yourself. 1 of 2: Assemblymember Jane Doe');
  });
  it('advances as each one is opened, in any order', () => {
    const w = selfSendWalkthrough([], [assembly, stateSen], { A2: 'email_opened' });
    expect(w).toMatchObject({ opened: 1, position: 2, next: { id: 'A1' } });
    const done = selfSendWalkthrough([], [assembly, stateSen], { A1: 'email_opened', A2: 'form_opened' });
    expect(done).toMatchObject({ opened: 2, position: 2, next: null });
  });
  it('is absent when there is nothing to self-send', () => {
    expect(selfSendWalkthrough([senator], [], { S1: 'cwc_submitted' })).toBeNull();
  });
});

describe('done screen status mapping', () => {
  it('maps each status to what the person may be told', () => {
    expect(doneKindFor(undefined)).toBe('not_started');
    expect(doneKindFor('')).toBe('not_started');
    expect(doneKindFor('cwc_delivered')).toBe('sent');
    expect(doneKindFor('webform_delivered')).toBe('sent');
    expect(doneKindFor('cwc_submitted')).toBe('sending');
    expect(doneKindFor('webform_submitted')).toBe('sending');
    expect(doneKindFor('cwc_held')).toBe('held');
    expect(doneKindFor('webform_held')).toBe('held');
    expect(doneKindFor('pending_review')).toBe('held');
    expect(doneKindFor('cwc_refused')).toBe('not_delivered');
    expect(doneKindFor('cwc_failed')).toBe('not_delivered');
    expect(doneKindFor('cwc_blocked')).toBe('not_delivered');
    expect(doneKindFor('webform_skipped')).toBe('not_delivered');
    expect(doneKindFor('email_opened')).toBe('opened');
    expect(doneKindFor('form_opened')).toBe('form_opened');
    expect(doneKindFor('website_opened')).toBe('form_opened');
    expect(doneKindFor('email_copied')).toBe('copied');
    expect(doneKindFor('called')).toBe('called');
  });

  it('only a confirmed delivery reads as sent', () => {
    for (const status of knownStatuses()) {
      const line = doneLineFor(senator, status, en);
      if (deliveryStatusInfo(status).outcome !== 'delivered') expect(line.text).not.toMatch(/^Sent to/);
    }
  });

  it('writes the English lines', () => {
    expect(doneLineFor(senator, 'cwc_delivered', en).text).toBe('Delivered to Sen. Jacky Rosen’s office.');
    expect(doneLineFor(senator, 'cwc_submitted', en).text).toBe('On its way to Sen. Jacky Rosen’s office. Sign in with this email address to see when it arrives.');
    expect(doneLineFor(senator, 'cwc_held', en).text).toBe('Sen. Jacky Rosen: Being checked before delivery.');
    expect(doneLineFor(senator, 'cwc_refused', en).text).toBe('Sen. Jacky Rosen: Address not found. The office could not confirm your street address. Check the house number, then write to them again.');
    expect(doneLineFor(senator, 'cwc_failed', en).text).toBe('Sen. Jacky Rosen: Not delivered. We could not deliver this letter. Write to them again and press Open in my email to send it yourself.');
    expect(doneLineFor(assembly, 'email_opened', en).text).toBe('Assemblymember Jane Doe: Opened in your email. It is not sent until you press send there.');
    expect(doneLineFor(assembly, undefined, en).text).toBe('Assemblymember Jane Doe: Not sent yet.');
  });

  it('writes the Spanish lines', () => {
    expect(doneLineFor(senator, 'cwc_delivered', es).text).toBe('Entregada a la oficina de Sen. Jacky Rosen.');
    expect(doneLineFor(senator, 'cwc_submitted', es).text).toBe('En camino a la oficina de Sen. Jacky Rosen. Inicie sesión con este correo para ver cuándo llega.');
    expect(doneLineFor(senator, 'cwc_held', es).text).toBe('Sen. Jacky Rosen: En revisión antes de la entrega.');
    expect(doneLineFor(senator, 'cwc_failed', es).text).toBe('Sen. Jacky Rosen: No entregada. No pudimos entregar esta carta. Vuelva a escribirles y presione Abrir en mi correo para enviarla usted.');
    expect(doneLineFor(assembly, 'email_opened', es).text).toBe('Assemblymember Jane Doe: Abierta en su correo. No se envía hasta que usted presione enviar ahí.');
    expect(doneLineFor(assembly, undefined, es).text).toBe('Assemblymember Jane Doe: Todavía no se ha enviado.');
  });

  it('offers a way back only for a message that was not started', () => {
    expect(doneLineFor(assembly, undefined, en).canGoBack).toBe(true);
    expect(doneLineFor(assembly, 'email_opened', en).canGoBack).toBe(false);
    expect(doneLineFor(senator, 'cwc_submitted', en).canGoBack).toBe(false);
  });

  it('nothing sent: no check, nothing claimed', () => {
    const s = summarizeDone([senator, assembly], {}, en);
    expect(s.anyActed).toBe(false);
    expect(s.anyDeliveredByUs).toBe(false);
    expect(s.allActed).toBe(false);
    expect(s.lines.every((l) => l.kind === 'not_started')).toBe(true);
  });

  it('a failed delivery alone earns no check', () => {
    const s = summarizeDone([senator], { S1: 'cwc_failed' }, en);
    expect(s.anyActed).toBe(false);
  });

  it('mixed statuses', () => {
    const s = summarizeDone([senator, rep, assembly, stateSen], { S1: 'cwc_submitted', H1: 'cwc_held', A1: 'email_opened' }, en);
    expect(s.anyActed).toBe(true);
    expect(s.anyDeliveredByUs).toBe(true);
    expect(s.allActed).toBe(false);
    expect(s.lines.map((l) => l.kind)).toEqual(['sending', 'held', 'opened', 'not_started']);
  });

  it('only self-send opened: acted, but nothing is with us', () => {
    const s = summarizeDone([assembly], { A1: 'email_opened' }, en);
    expect(s).toMatchObject({ anyActed: true, anyDeliveredByUs: false, allActed: true });
  });
});

describe('starter placeholder block', () => {
  it('catches the starter prompts in both languages', () => {
    expect(hasStarterPlaceholder(`Dear Senator Rosen,\n\n${STARTER_PLACEHOLDER_EN}\n\nSincerely`)).toBe(true);
    expect(hasStarterPlaceholder(`Le escribo sobre esto.\n\n${STARTER_PLACEHOLDER_ES}`)).toBe(true);
    // The /contact starter draft uses a shorter wording of the same prompt.
    expect(hasStarterPlaceholder('[Add a sentence or two about why this matters to you personally.]')).toBe(true);
  });
  it('lets a finished message through', () => {
    expect(hasStarterPlaceholder('Dear Senator Rosen,\n\nMy daughter waited nine months for child care.\n\nSincerely')).toBe(false);
    expect(hasStarterPlaceholder('I support H.R. 1234 [the child care bill].')).toBe(false);
    expect(hasStarterPlaceholder('')).toBe(false);
    expect(hasStarterPlaceholder(null)).toBe(false);
  });
});

describe('review and done copy', () => {
  const strings = (c: typeof en): string[] => [
    c.reviewMix(3, 2), c.reviewMix(3, 1), c.reviewAllDelivered, c.sendEachBelow,
    c.groupDeliveredHeading, c.groupDeliveredHelp, c.groupSelfHeading, c.groupSelfHelp,
    c.walkthrough(2, 1, 'X'), c.walkthroughDone(2), c.placeholderBlock, c.finishInEmail,
    c.doneSent('X'), c.doneSending('X'), c.doneLabelled('X', 'Y'), c.doneOpened('X'),
    c.doneFormOpened('X'), c.doneCopied('X'), c.doneCalled('X'), c.doneNotSent('X'), c.doneGoBack,
  ];
  it('has no em dashes and no talk of how it works, in either language', () => {
    for (const s of [...strings(en), ...strings(es)]) {
      expect(s).not.toMatch(/—|–/);
      expect(s).not.toMatch(/CWC|queue|API|our system|maintenance/i);
    }
  });
  it('the mixed header counts both groups', () => {
    expect(en.reviewMix(3, 2)).toBe('Press Send on 3 of these and we deliver them. The other 2 open in your email, and you send them from there.');
    expect(en.reviewMix(3, 1)).toBe('Press Send on 3 of these and we deliver them. The other one opens in your email, and you send it from there.');
  });
});

describe('doneHeadline matches the lines under it', () => {
  const two = [senator, assembly];
  it('says Sent only when every message was delivered', () => {
    const s = summarizeDone(two, { S1: 'cwc_delivered', A1: 'cwc_delivered' }, en);
    expect(doneHeadline(s, en)).toBe('Sent');
  });
  it('says On its way, not Sent, while any of ours is still travelling', () => {
    const s = summarizeDone(two, { S1: 'cwc_delivered', A1: 'cwc_submitted' }, en);
    expect(doneHeadline(s, en)).toBe('On its way');
    expect(doneHeadline(s, es)).toBe('En camino');
  });
  it('does not say Sent when one is ours and one is only opened in the writer\'s email', () => {
    const s = summarizeDone(two, { S1: 'cwc_submitted', A1: 'email_opened' }, en);
    expect(doneHeadline(s, en)).toBe('Finish in your email');
  });
  it('counts when some are sent and some are not', () => {
    const s = summarizeDone(two, { S1: 'sent' }, en);
    expect(doneHeadline(s, en)).toBe('1 of 2 sent or opened in your email');
    expect(doneHeadline(s, es)).toBe('1 de 2 enviadas o abiertas en su correo');
  });
  it('counts opened self-sends as sent', () => {
    const s = summarizeDone(two, { S1: 'sent', A1: 'email_copied' }, en);
    expect(s.actedCount).toBe(2);
  });
  it('keeps the finish and nothing-sent cases', () => {
    expect(doneHeadline(summarizeDone([assembly], { A1: 'email_copied' }, en), en)).toBe('Finish in your email');
    expect(doneHeadline(summarizeDone(two, {}, en), en)).toBe('Nothing sent yet');
  });
});

describe('placeholderRange', () => {
  it('finds the bracketed prompt', () => {
    const body = `Dear Rep,\n\n${STARTER_PLACEHOLDER_EN}\n\nThank you.`;
    const r = placeholderRange(body)!;
    expect(body.slice(r.start, r.end)).toBe(STARTER_PLACEHOLDER_EN);
  });
  it('finds the Spanish prompt and returns null once replaced', () => {
    expect(placeholderRange(`Estimado:\n${STARTER_PLACEHOLDER_ES}`)).not.toBeNull();
    expect(placeholderRange('Mi historia real.')).toBeNull();
  });
});
