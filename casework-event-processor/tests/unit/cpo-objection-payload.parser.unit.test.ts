import { EventError } from '../../src/errors';
import {
  parseCpoObjectionRecordedPayload,
  parseCpoObjectionWithdrawalRecordedPayload,
} from '../../src/validation/cpo-objection-payload.parser';

const NOW = new Date('2026-12-16T12:00:00.000Z');

const recorded = (overrides: Record<string, unknown> = {}, contact: Record<string, unknown> = {}) => ({
  salesforceObjectionId: 'a0X8d00000Abc12EAB',
  source: 'LETTER',
  dateSubmitted: '2026-12-14',
  objectorType: 'myself',
  contact: {
    name: 'Ann Lee',
    email: null,
    organisationName: null,
    address: { line1: '4 Mill Row', line2: '', townCity: 'Northtown', county: null, postcode: 'NT4 1AA' },
    ...contact,
  },
  objectionSummary: 'I object to the access route.',
  ...overrides,
});

const withdrawal = (overrides: Record<string, unknown> = {}) => ({
  salesforceWithdrawalId: 'a0Y8d00000Xyz34EAB',
  objectionReference: 'OBJ-000002',
  source: 'EMAIL',
  dateSubmitted: '2026-12-15',
  reason: null,
  ...overrides,
});

const errorOf = (work: () => unknown): EventError => {
  try {
    work();
  } catch (error) {
    return error as EventError;
  }
  throw new Error('expected an error');
};

describe('parseCpoObjectionRecordedPayload (SYEIA-2968)', () => {
  it('parses a letter objection with no email, objecting as the contact', () => {
    expect(parseCpoObjectionRecordedPayload(recorded(), NOW)).toEqual({
      salesforceObjectionId: 'a0X8d00000Abc12EAB',
      source: 'LETTER',
      dateSubmitted: '2026-12-14',
      objectorType: 'myself',
      contact: {
        name: 'Ann Lee',
        email: null,
        organisationName: null,
        address: { line1: '4 Mill Row', line2: null, townCity: 'Northtown', county: null, postcode: 'NT4 1AA' },
      },
      objectorName: 'Ann Lee',
      objectionSummary: 'I object to the access route.',
    });
  });

  it('names an organisation as the objector, and a representative by the name given', () => {
    expect(
      parseCpoObjectionRecordedPayload(recorded({ objectorType: 'organisation' }, { organisationName: 'Northtown Parish Council' }), NOW),
    ).toMatchObject({ objectorName: 'Northtown Parish Council', contact: { organisationName: 'Northtown Parish Council' } });
    expect(
      parseCpoObjectionRecordedPayload(recorded({ objectorType: 'representative', objectorName: 'Ellis Family Trust' }), NOW).objectorName,
    ).toBe('Ellis Family Trust');
  });

  it('accepts a lower-case source and today\'s UK date', () => {
    expect(parseCpoObjectionRecordedPayload(recorded({ source: 'email', dateSubmitted: '2026-12-16' }, { email: 'ann@example.com' }), NOW))
      .toMatchObject({ source: 'EMAIL', dateSubmitted: '2026-12-16', contact: { email: 'ann@example.com' } });
  });

  it.each([
    ['salesforceObjectionId', recorded({ salesforceObjectionId: ' ' })],
    ['source', recorded({ source: 'ONLINE' })],
    ['dateSubmitted (future)', recorded({ dateSubmitted: '2026-12-17' })],
    ['dateSubmitted (not a date)', recorded({ dateSubmitted: '2026-02-30' })],
    ['objectorType', recorded({ objectorType: 'agent' })],
    ['contact', recorded({ contact: null })],
    ['contact.name', recorded({}, { name: '' })],
    ['contact.email for an email objection', recorded({ source: 'EMAIL' })],
    ['contact.email format', recorded({}, { email: 'not-an-email' })],
    ['contact.organisationName', recorded({ objectorType: 'organisation' })],
    ['objectorName for a representative', recorded({ objectorType: 'representative' })],
    ['contact.address.postcode', recorded({}, { address: { line1: '4 Mill Row', townCity: 'Northtown' } })],
    ['objectionSummary', recorded({ objectionSummary: '' })],
    ['objectionSummary length', recorded({ objectionSummary: 'x'.repeat(4001) })],
  ])('rejects an invalid %s without retrying', (_field, payload) => {
    const error = errorOf(() => parseCpoObjectionRecordedPayload(payload, NOW));
    expect(error).toBeInstanceOf(EventError);
    expect(error).toMatchObject({ code: 'INVALID_CPO_OBJECTION_PAYLOAD', retryable: false });
  });

  it.each(['a@b', '@b.co', 'a@b.', 'a@@b.co', 'a b@c.co'])('rejects %s as an email address', (email) => {
    expect(errorOf(() => parseCpoObjectionRecordedPayload(recorded({}, { email }), NOW))).toMatchObject({ code: 'INVALID_CPO_OBJECTION_PAYLOAD' });
  });

  it('checks a long email-like value quickly', () => {
    const started = Date.now();
    errorOf(() => parseCpoObjectionRecordedPayload(recorded({}, { email: `!@!.${'!.'.repeat(98)}` }), NOW));
    expect(Date.now() - started).toBeLessThan(100);
  });

  it('does not put field values in the error message', () => {
    const error = errorOf(() => parseCpoObjectionRecordedPayload(recorded({}, { email: 'ann.lee-private' }), NOW));
    expect(error.message).not.toContain('ann.lee-private');
  });
});

describe('parseCpoObjectionWithdrawalRecordedPayload (SYEIA-2971)', () => {
  it('parses a withdrawal with no reason', () => {
    expect(parseCpoObjectionWithdrawalRecordedPayload(withdrawal(), NOW)).toEqual({
      salesforceWithdrawalId: 'a0Y8d00000Xyz34EAB',
      objectionReference: 'OBJ-000002',
      source: 'EMAIL',
      dateSubmitted: '2026-12-15',
      reason: null,
    });
  });

  it.each([
    ['salesforceWithdrawalId', withdrawal({ salesforceWithdrawalId: null })],
    ['objectionReference', withdrawal({ objectionReference: 'REF-1' })],
    ['reason length', withdrawal({ reason: 'x'.repeat(201) })],
    ['dateSubmitted', withdrawal({ dateSubmitted: '2027-01-01' })],
  ])('rejects an invalid %s', (_field, payload) => {
    expect(errorOf(() => parseCpoObjectionWithdrawalRecordedPayload(payload, NOW))).toMatchObject({ code: 'INVALID_CPO_OBJECTION_PAYLOAD' });
  });
});
