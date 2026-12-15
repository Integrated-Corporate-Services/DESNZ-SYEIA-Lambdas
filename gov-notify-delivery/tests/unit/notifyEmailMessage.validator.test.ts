import { FatalEventError } from '../../src/errors';
import { isValidEmailAddress, parseNotifyEmailMessage } from '../../src/validators/notifyEmailMessage.validator';

const VALID = {
  schemaVersion: 1,
  channel: 'EMAIL',
  templateId: 'template-s37',
  templateName: 'S37 Application Submitted',
  emailAddress: 'applicant@example.invalid',
  personalisation: { applicant_name: 'Test Applicant' },
  reference: 'app-submitted-0f2917d9-45aa-4605-8df5-ebae04c2bc25-0123456789abcdef',
  purposeCode: 'APPLICATION',
  entityType: 'application',
  entityId: '0f2917d9-45aa-4605-8df5-ebae04c2bc25',
  userId: '223e4567-e89b-12d3-a456-426614174000',
  correlationId: '4b8e3c1a-1111-4222-8333-444455556666',
  requestedAt: '2026-12-09T10:15:00.000Z',
};

function body(overrides: Record<string, unknown> = {}, remove: string[] = []): string {
  const message: Record<string, unknown> = { ...VALID, ...overrides };
  for (const key of remove) delete message[key];
  return JSON.stringify(message);
}

function failureOf(raw: string): FatalEventError {
  try {
    parseNotifyEmailMessage(raw);
  } catch (error) {
    return error as FatalEventError;
  }
  throw new Error('expected the message to be rejected');
}

describe('parseNotifyEmailMessage', () => {
  it('accepts the message the backend sends', () => {
    expect(parseNotifyEmailMessage(body())).toEqual(VALID);
  });

  it('accepts a message without the optional userId', () => {
    expect(parseNotifyEmailMessage(body({}, ['userId']))).not.toHaveProperty('userId');
  });

  it('ignores unknown extra fields', () => {
    expect(() => parseNotifyEmailMessage(body({ somethingNew: true }))).not.toThrow();
  });

  it.each([
    ['not JSON', 'not-json', 'not valid JSON'],
    ['an array', '[]', 'must be a JSON object'],
    ['null', 'null', 'must be a JSON object'],
    ['a string', '"text"', 'must be a JSON object'],
  ])('rejects a body that is %s as fatal', (_label, raw, expected) => {
    const error = failureOf(raw);
    expect(error).toBeInstanceOf(FatalEventError);
    expect(error.message).toContain(expected);
  });

  it.each([
    ['schemaVersion 2', { schemaVersion: 2 }, 'schemaVersion must be 1'],
    ['schemaVersion "1"', { schemaVersion: '1' }, 'schemaVersion must be 1'],
    ['channel SMS', { channel: 'SMS' }, 'channel must be EMAIL'],
    ['blank templateId', { templateId: '  ' }, 'templateId is required'],
    ['numeric templateName', { templateName: 5 }, 'templateName is required'],
    ['blank reference', { reference: '' }, 'reference is required'],
    ['too-long reference', { reference: 'r'.repeat(256) }, 'reference must be at most 255'],
    ['missing purposeCode', { purposeCode: undefined }, 'purposeCode is required'],
    ['unsupported entityType', { entityType: 'consultation' }, 'entityType must be one of application'],
    ['invalid email', { emailAddress: 'not-an-email' }, 'emailAddress is not a valid email address'],
    ['email with spaces', { emailAddress: 'a b@example.invalid' }, 'emailAddress is not a valid email address'],
    ['entityId not a UUID', { entityId: 'abc' }, 'entityId must be a UUID'],
    ['correlationId not a UUID', { correlationId: 'corr-1' }, 'correlationId must be a UUID'],
    ['personalisation array', { personalisation: [] }, 'personalisation must be an object'],
    ['personalisation null', { personalisation: null }, 'personalisation must be an object'],
    ['blank userId', { userId: '' }, 'userId must be a non-empty string'],
    ['requestedAt not a date', { requestedAt: 'yesterday' }, 'requestedAt must be an ISO date-time'],
  ])('rejects %s as fatal', (_label, overrides, expected) => {
    const error = failureOf(body(overrides));
    expect(error).toBeInstanceOf(FatalEventError);
    expect(error.message).toContain(expected);
  });

  it('accepts a 255 character reference', () => {
    expect(() => parseNotifyEmailMessage(body({ reference: 'r'.repeat(255) }))).not.toThrow();
  });

  it('lists every problem at once', () => {
    const error = failureOf(body({ channel: 'SMS', entityId: 'abc' }, ['templateId']));
    expect(error.message).toContain('channel must be EMAIL');
    expect(error.message).toContain('templateId is required');
    expect(error.message).toContain('entityId must be a UUID');
  });

  it('never puts the email address or personalisation into the error', () => {
    const error = failureOf(body({ emailAddress: 'bad address@example.invalid', correlationId: 'x' }));
    expect(error.message).not.toContain('example.invalid');
    expect(error.message).not.toContain('Test Applicant');
  });
});

describe('isValidEmailAddress', () => {
  it.each(['applicant@example.invalid', 'first.last+tag@sub.example.invalid', 'a@b.co'])('accepts %s', (address) => {
    expect(isValidEmailAddress(address)).toBe(true);
  });

  it.each([
    ['an empty string', ''],
    ['no @', 'applicant.example.invalid'],
    ['two @', 'a@b@example.invalid'],
    ['nothing before the @', '@example.invalid'],
    ['no dot in the domain', 'applicant@localhost'],
    ['a dot at the start of the domain', 'applicant@.example.invalid'],
    ['a dot at the end of the domain', 'applicant@example.'],
    ['two dots together in the domain', 'applicant@example..invalid'],
    ['a tab', 'appli\tcant@example.invalid'],
    ['more than 254 characters', `${'a'.repeat(240)}@example.invalid`],
  ])('rejects %s', (_label, address) => {
    expect(isValidEmailAddress(address)).toBe(false);
  });

  it('accepts an address of exactly 254 characters', () => {
    const address = `${'a'.repeat(254 - '@example.invalid'.length)}@example.invalid`;
    expect(address).toHaveLength(254);
    expect(isValidEmailAddress(address)).toBe(true);
  });
});
