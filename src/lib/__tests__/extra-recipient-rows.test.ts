import { describe, it, expect } from 'vitest';
import { validateExtraRecipients, extraRecipientsPayload, EXTRA_NAME_ERROR, EXTRA_EMAIL_ERROR } from '../extra-recipients';

describe('validateExtraRecipients', () => {
  it('ignores a row left completely empty', () => {
    expect(validateExtraRecipients([{ name: '', title: '', email: '' }])).toEqual({});
  });
  it('asks for a name when a row has only an email', () => {
    expect(validateExtraRecipients([{ name: '', title: '', email: 'a@b.org' }])).toEqual({ 'extra-0-name': EXTRA_NAME_ERROR });
  });
  it('asks for a valid email when a row has only a name', () => {
    expect(validateExtraRecipients([{ name: 'Committee', title: '', email: '' }])).toEqual({ 'extra-0-email': EXTRA_EMAIL_ERROR });
    expect(validateExtraRecipients([{ name: 'Committee', title: '', email: 'nope' }])).toEqual({ 'extra-0-email': EXTRA_EMAIL_ERROR });
  });
  it('reports the row that is wrong', () => {
    const rows = [
      { name: 'Committee', title: '', email: 'c@leg.state.nv.us' },
      { name: 'X', title: '', email: 'bad' },
    ];
    expect(Object.keys(validateExtraRecipients(rows)).sort()).toEqual(['extra-1-email', 'extra-1-name']);
  });
  it('sends complete rows, trimmed', () => {
    expect(extraRecipientsPayload([{ name: ' Committee ', title: ' ', email: ' c@leg.state.nv.us ' }])).toEqual([
      { name: 'Committee', title: undefined, email: 'c@leg.state.nv.us' },
    ]);
  });
});
