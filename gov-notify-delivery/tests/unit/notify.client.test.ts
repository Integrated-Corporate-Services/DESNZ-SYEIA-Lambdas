const mockSendEmail = jest.fn();
const mockGetNotifications = jest.fn();
const mockSetClient = jest.fn();
const mockNotifyClient = jest.fn((apiKey: string) => {
  void apiKey;
  return { sendEmail: mockSendEmail, getNotifications: mockGetNotifications, setClient: mockSetClient };
});
jest.mock('notifications-node-client', () => ({ NotifyClient: mockNotifyClient }));
const mockAxiosCreate = jest.fn((config: unknown) => ({ config }));
jest.mock('axios', () => ({ __esModule: true, default: { create: mockAxiosCreate } }));
const mockGetNotifyApiKey = jest.fn();
const mockClearCache = jest.fn();
jest.mock('../../src/config/notify.config', () => ({
  getNotifyApiKey: mockGetNotifyApiKey,
  clearNotifyApiKeyCache: mockClearCache,
}));

type ClientModule = typeof import('../../src/clients/notify.client');

function loadClient(): ClientModule {
  let loaded = {} as ClientModule;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('../../src/clients/notify.client');
  });
  return loaded;
}

function httpError(status: number | undefined, errors?: Array<{ error?: string; message?: string }>, code?: string) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    code,
    response: status === undefined ? undefined : { status, data: { errors } },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetNotifyApiKey.mockResolvedValue('key-1');
  mockSendEmail.mockResolvedValue({ data: { id: 'notify-1' } });
  mockGetNotifications.mockResolvedValue({ data: { notifications: [] } });
});

describe('sendEmail', () => {
  it('sends the email with its personalisation and reference and returns the Notify id', async () => {
    const { sendEmail } = loadClient();

    await expect(sendEmail('template-1', 'a@example.invalid', { name: 'A' }, 'ref-1')).resolves.toBe('notify-1');

    expect(mockSendEmail).toHaveBeenCalledWith('template-1', 'a@example.invalid', { personalisation: { name: 'A' }, reference: 'ref-1' });
  });

  it('gives the Notify client an HTTP client with a request timeout', async () => {
    const { sendEmail } = loadClient();
    await sendEmail('t', 'a@example.invalid', {}, 'ref-1');

    expect(mockAxiosCreate).toHaveBeenCalledWith({ timeout: 10_000 });
    expect(mockSetClient).toHaveBeenCalledTimes(1);
  });

  it('creates the Notify client once while the key stays the same', async () => {
    const { sendEmail } = loadClient();
    await sendEmail('t', 'a@example.invalid', {}, 'ref-1');
    await sendEmail('t', 'a@example.invalid', {}, 'ref-2');
    expect(mockNotifyClient).toHaveBeenCalledTimes(1);
  });

  it('creates a new Notify client when the key changes', async () => {
    const { sendEmail } = loadClient();
    await sendEmail('t', 'a@example.invalid', {}, 'ref-1');
    mockGetNotifyApiKey.mockResolvedValue('key-2');
    await sendEmail('t', 'a@example.invalid', {}, 'ref-2');
    expect(mockNotifyClient).toHaveBeenCalledTimes(2);
    expect(mockNotifyClient).toHaveBeenLastCalledWith('key-2');
  });

  it('fails when Notify returns no notification id', async () => {
    mockSendEmail.mockResolvedValue({ data: {} });
    await expect(loadClient().sendEmail('t', 'a@example.invalid', {}, 'ref-1')).rejects.toThrow('no notification id');
  });

  it('passes Notify errors to the caller', async () => {
    mockSendEmail.mockRejectedValue(httpError(500));
    await expect(loadClient().sendEmail('t', 'a@example.invalid', {}, 'ref-1')).rejects.toThrow('status code 500');
  });
});

describe('findEmailByReference', () => {
  it('looks up email notifications by reference and returns the first id', async () => {
    mockGetNotifications.mockResolvedValue({ data: { notifications: [{ id: 'notify-earlier' }, { id: 'notify-older' }] } });

    await expect(loadClient().findEmailByReference('ref-1')).resolves.toBe('notify-earlier');
    expect(mockGetNotifications).toHaveBeenCalledWith('email', undefined, 'ref-1');
  });

  it.each([{ data: { notifications: [] } }, { data: {} }, undefined])('returns null when nothing is found (%p)', async (response) => {
    mockGetNotifications.mockResolvedValue(response);
    await expect(loadClient().findEmailByReference('ref-1')).resolves.toBeNull();
  });
});

describe('classifyNotifyError', () => {
  it.each([400, 404, 413, 422])('treats HTTP %p as permanent', (status) => {
    expect(loadClient().classifyNotifyError(httpError(status)).kind).toBe('PERMANENT');
  });

  it.each([408, 429, 500, 502, 503, 504])('treats HTTP %p as retryable', (status) => {
    expect(loadClient().classifyNotifyError(httpError(status)).kind).toBe('RETRYABLE');
  });

  it('treats an authentication error (403) as retryable and clears the cached key, so a rotated key is picked up', () => {
    const result = loadClient().classifyNotifyError(httpError(403));
    expect(result.kind).toBe('RETRYABLE');
    expect(mockClearCache).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a timeout', httpError(undefined, undefined, 'ECONNABORTED')],
    ['a network error', httpError(undefined, undefined, 'ECONNRESET')],
    ['a plain string', 'boom'],
    ['undefined', undefined],
  ])('treats %s, with no HTTP response, as retryable', (_label, failure) => {
    const result = loadClient().classifyNotifyError(failure);
    expect(result.kind).toBe('RETRYABLE');
    expect(result.statusCode).toBeNull();
  });

  it('uses the Notify error messages when present', () => {
    const result = loadClient().classifyNotifyError(
      httpError(400, [{ error: 'ValidationError', message: 'email_address Not a valid email address' }, { error: 'BadRequestError' }]),
    );
    expect(result).toEqual({
      kind: 'PERMANENT',
      statusCode: 400,
      message: 'email_address Not a valid email address; BadRequestError',
    });
  });

  it('limits the message to 500 characters', () => {
    const result = loadClient().classifyNotifyError(httpError(400, [{ message: 'x'.repeat(2_000) }]));
    expect(result.message).toHaveLength(500);
  });
});
