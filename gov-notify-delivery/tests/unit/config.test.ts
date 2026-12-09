const mockSqsSend = jest.fn();
jest.mock('@aws-sdk/client-sqs', () => ({
  SQSClient: jest.fn(() => ({ send: mockSqsSend })),
  SendMessageCommand: jest.fn((input) => ({ input })),
}));
jest.mock('../../src/util/logger', () => ({
  createLogger: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

import { validateEnvironment } from '../../src/config/env.config';
import { sqsRepository } from '../../src/repositories/sqs.repository';

const ENV_NAMES = [
  'DATABASE_URL',
  'HOST_NAME',
  'DB_HOST',
  'DB_NAME',
  'DB_CREDENTIALS',
  'NOTIFY_FATAL_QUEUE_URL',
  'SQS_DLQ_URL',
  'NOTIFY_API_KEY',
  'NOTIFY_API_KEY_PARAMETER',
];
const saved = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));

beforeEach(() => {
  jest.clearAllMocks();
  for (const name of ENV_NAMES) delete process.env[name];
  process.env.DATABASE_URL = 'postgresql://test-user@localhost:5432/test_db';
  process.env.NOTIFY_FATAL_QUEUE_URL = 'https://sqs.eu-west-2.amazonaws.com/000000000000/test-fatal';
  process.env.NOTIFY_API_KEY_PARAMETER = '/TEST/NOTIFY/API/KEY';
});

afterAll(() => {
  for (const name of ENV_NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

describe('validateEnvironment', () => {
  it('passes with a database, a fatal queue and a Notify key parameter', () => {
    expect(() => validateEnvironment()).not.toThrow();
  });

  it('passes with NOTIFY_API_KEY instead of the parameter', () => {
    delete process.env.NOTIFY_API_KEY_PARAMETER;
    process.env.NOTIFY_API_KEY = 'test-key';
    expect(() => validateEnvironment()).not.toThrow();
  });

  it.each(['', '   '])('fails when neither Notify key setting has a value (%p)', (value) => {
    process.env.NOTIFY_API_KEY_PARAMETER = value;
    expect(() => validateEnvironment()).toThrow('Missing Notify API key config');
  });

  it('fails without a fatal queue', () => {
    delete process.env.NOTIFY_FATAL_QUEUE_URL;
    expect(() => validateEnvironment()).toThrow('NOTIFY_FATAL_QUEUE_URL');
  });

  it('fails without database settings', () => {
    delete process.env.DATABASE_URL;
    expect(() => validateEnvironment()).toThrow('Missing database config');
  });
});

describe('sqsRepository.publishFatalMessage', () => {
  it('sends the reason, reference and original body to the fatal queue', async () => {
    mockSqsSend.mockResolvedValue({});

    await sqsRepository.publishFatalMessage({
      reference: 'ref-1',
      correlationId: 'corr-1',
      reason: 'bad message',
      originalPayload: '{"raw":true}',
    });

    const { input } = mockSqsSend.mock.calls[0][0];
    expect(input.QueueUrl).toBe(process.env.NOTIFY_FATAL_QUEUE_URL);
    expect(JSON.parse(input.MessageBody)).toEqual({
      reference: 'ref-1',
      correlationId: 'corr-1',
      reason: 'bad message',
      originalPayload: '{"raw":true}',
    });
    expect(input.MessageAttributes.reference.StringValue).toBe('ref-1');
  });

  it('uses "unknown" as the reference attribute when the message had no reference', async () => {
    mockSqsSend.mockResolvedValue({});

    await sqsRepository.publishFatalMessage({ reference: null, correlationId: null, reason: 'not JSON', originalPayload: 'x' });

    expect(mockSqsSend.mock.calls[0][0].input.MessageAttributes.reference.StringValue).toBe('unknown');
  });

  it('fails when no fatal queue is configured', async () => {
    delete process.env.NOTIFY_FATAL_QUEUE_URL;
    await expect(
      sqsRepository.publishFatalMessage({ reference: 'ref-1', correlationId: null, reason: 'x', originalPayload: 'x' }),
    ).rejects.toThrow('FATAL_QUEUE_URL not configured');
  });
});
