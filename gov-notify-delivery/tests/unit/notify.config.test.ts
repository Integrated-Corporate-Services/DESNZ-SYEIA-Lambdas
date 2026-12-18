const mockSend = jest.fn();
jest.mock('@aws-sdk/client-ssm', () => ({
  SSMClient: jest.fn(() => ({ send: mockSend })),
  GetParameterCommand: jest.fn((input) => ({ input })),
}));

type ConfigModule = typeof import('../../src/config/notify.config');

function loadConfig(): ConfigModule {
  let loaded = {} as ConfigModule;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('../../src/config/notify.config');
  });
  return loaded;
}

const ENV_NAMES = ['NOTIFY_API_KEY', 'NOTIFY_API_KEY_PARAMETER'];
const saved = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));

beforeEach(() => {
  jest.clearAllMocks();
  for (const name of ENV_NAMES) delete process.env[name];
  mockSend.mockResolvedValue({ Parameter: { Value: 'key-from-ssm' } });
});

afterAll(() => {
  for (const name of ENV_NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

describe('getNotifyApiKey', () => {
  it('uses NOTIFY_API_KEY when it is set, without calling SSM', async () => {
    process.env.NOTIFY_API_KEY = ' key-direct ';
    process.env.NOTIFY_API_KEY_PARAMETER = '/NOTIFY/API/KEY';

    await expect(loadConfig().getNotifyApiKey()).resolves.toBe('key-direct');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('reads and decrypts the key from the SSM parameter', async () => {
    process.env.NOTIFY_API_KEY_PARAMETER = '/NOTIFY/API/KEY';

    await expect(loadConfig().getNotifyApiKey()).resolves.toBe('key-from-ssm');
    expect(mockSend.mock.calls[0][0].input).toEqual({ Name: '/NOTIFY/API/KEY', WithDecryption: true });
  });

  it('caches the SSM value for 15 minutes, then reads it again', async () => {
    process.env.NOTIFY_API_KEY_PARAMETER = '/NOTIFY/API/KEY';
    const { getNotifyApiKey } = loadConfig();

    await getNotifyApiKey(0);
    await getNotifyApiKey(15 * 60 * 1000 - 1);
    expect(mockSend).toHaveBeenCalledTimes(1);

    mockSend.mockResolvedValue({ Parameter: { Value: 'rotated-key' } });
    await expect(getNotifyApiKey(15 * 60 * 1000)).resolves.toBe('rotated-key');
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('reads SSM again after the cache is cleared', async () => {
    process.env.NOTIFY_API_KEY_PARAMETER = '/NOTIFY/API/KEY';
    const { getNotifyApiKey, clearNotifyApiKeyCache } = loadConfig();

    await getNotifyApiKey(0);
    clearNotifyApiKeyCache();
    await getNotifyApiKey(1);

    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('fails when neither setting is present', async () => {
    await expect(loadConfig().getNotifyApiKey()).rejects.toThrow('Notify API key is not configured');
  });

  it.each([{ Parameter: { Value: '   ' } }, { Parameter: {} }, {}])('fails when the SSM parameter has no value (%p)', async (response) => {
    process.env.NOTIFY_API_KEY_PARAMETER = '/NOTIFY/API/KEY';
    mockSend.mockResolvedValue(response);
    await expect(loadConfig().getNotifyApiKey()).rejects.toThrow('has no value');
  });

  it('treats an SSM parameter ARN in NOTIFY_API_KEY as the parameter to read, not as the key', async () => {
    const arn = 'arn:aws:ssm:eu-west-2:000000000000:parameter/NOTIFY/API/KEY';
    process.env.NOTIFY_API_KEY = arn;

    await expect(loadConfig().getNotifyApiKey()).resolves.toBe('key-from-ssm');
    expect(mockSend.mock.calls[0][0].input).toEqual({ Name: arn, WithDecryption: true });
  });

  it('prefers NOTIFY_API_KEY_PARAMETER when NOTIFY_API_KEY holds an SSM ARN', async () => {
    process.env.NOTIFY_API_KEY = 'arn:aws:ssm:eu-west-2:000000000000:parameter/OTHER/KEY';
    process.env.NOTIFY_API_KEY_PARAMETER = '/NOTIFY/API/KEY';

    await loadConfig().getNotifyApiKey();
    expect(mockSend.mock.calls[0][0].input).toEqual({ Name: '/NOTIFY/API/KEY', WithDecryption: true });
  });

  it.each(['arn:aws:secretsmanager:eu-west-2:000000000000:secret:notify', 'test_key-00000000-0000-0000-0000-000000000000-00000000-0000-0000-0000-000000000000'])(
    'uses %s as the key itself because it is not an SSM parameter ARN',
    async (value) => {
      process.env.NOTIFY_API_KEY = value;
      await expect(loadConfig().getNotifyApiKey()).resolves.toBe(value);
      expect(mockSend).not.toHaveBeenCalled();
    },
  );

  it('passes SSM errors to the caller, so the message is retried', async () => {
    process.env.NOTIFY_API_KEY_PARAMETER = '/NOTIFY/API/KEY';
    mockSend.mockRejectedValue(new Error('AccessDeniedException'));
    await expect(loadConfig().getNotifyApiKey()).rejects.toThrow('AccessDeniedException');
  });
});
