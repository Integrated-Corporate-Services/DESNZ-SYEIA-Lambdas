jest.mock('../../src/util/logger', () => ({
  createLogger: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));
jest.mock('../../src/repositories/sqs.repository', () => ({
  sqsRepository: { publishFatalMessage: jest.fn() },
}));
jest.mock('../../src/config/env.config', () => ({
  validateEnvironment: jest.fn(),
  getPool: jest.fn(),
}));
const mockDeliver = jest.fn();
jest.mock('../../src/services/emailDelivery.service', () => ({
  createDefaultEmailDeliveryService: jest.fn(() => ({ deliver: mockDeliver })),
}));

import type { Context, SQSEvent, SQSRecord } from 'aws-lambda';
import { handler, processRecord } from '../../handler';
import { getPool, validateEnvironment } from '../../src/config/env.config';
import { FatalEventError, RetryableProcessingError } from '../../src/errors';
import { sqsRepository } from '../../src/repositories/sqs.repository';

const VALID_MESSAGE = {
  schemaVersion: 1,
  channel: 'EMAIL',
  templateId: 'template-s37',
  templateName: 'S37 Application Submitted',
  emailAddress: 'applicant@example.invalid',
  personalisation: { applicant_name: 'Test Applicant' },
  reference: 'app-submitted-ref-1',
  purposeCode: 'APPLICATION',
  entityType: 'application',
  entityId: '0f2917d9-45aa-4605-8df5-ebae04c2bc25',
  correlationId: '4b8e3c1a-1111-4222-8333-444455556666',
  requestedAt: '2026-12-09T10:15:00.000Z',
};

function sqsRecord(messageId: string, body: string = JSON.stringify(VALID_MESSAGE)): SQSRecord {
  return {
    messageId,
    body,
    receiptHandle: `handle-${messageId}`,
    attributes: { ApproximateReceiveCount: '1' },
  } as unknown as SQSRecord;
}

const publishFatal = jest.mocked(sqsRepository.publishFatalMessage);
const deliverer = { deliver: mockDeliver };

beforeEach(() => {
  jest.clearAllMocks();
  mockDeliver.mockResolvedValue('SENT');
  publishFatal.mockResolvedValue(undefined);
});

describe('processRecord', () => {
  it.each(['SENT', 'ALREADY_SENT', 'ALREADY_FINAL', 'NOT_ELIGIBLE'])('completes the message when the outcome is %s', async (outcome) => {
    mockDeliver.mockResolvedValue(outcome);
    await expect(processRecord(sqsRecord('m1'), deliverer)).resolves.toBe('DONE');
    expect(publishFatal).not.toHaveBeenCalled();
  });

  it('moves an invalid message to the fatal queue with its original body, and completes it', async () => {
    const raw = '{"schemaVersion":1,"channel":"SMS"}';

    await expect(processRecord(sqsRecord('m1', raw), deliverer)).resolves.toBe('DONE');

    expect(mockDeliver).not.toHaveBeenCalled();
    expect(publishFatal).toHaveBeenCalledWith({
      reference: null,
      correlationId: null,
      reason: expect.stringContaining('channel must be EMAIL'),
      originalPayload: raw,
    });
  });

  it('moves a message the service rejects as fatal to the fatal queue, with its reference', async () => {
    mockDeliver.mockRejectedValue(new FatalEventError('No email record found for this reference'));

    await expect(processRecord(sqsRecord('m1'), deliverer)).resolves.toBe('DONE');

    expect(publishFatal).toHaveBeenCalledWith(
      expect.objectContaining({ reference: 'app-submitted-ref-1', correlationId: VALID_MESSAGE.correlationId }),
    );
  });

  it('retries a fatal message when it cannot be moved to the fatal queue, so it is never lost', async () => {
    mockDeliver.mockRejectedValue(new FatalEventError('bad'));
    publishFatal.mockRejectedValue(new Error('AccessDenied'));

    await expect(processRecord(sqsRecord('m1'), deliverer)).resolves.toBe('RETRY');
  });

  it.each([
    ['a retryable error', new RetryableProcessingError('Notify down')],
    ['an unexpected error', new Error('connection refused')],
    ['a thrown string', 'boom'],
  ])('retries the message on %s', async (_label, failure) => {
    mockDeliver.mockRejectedValue(failure);
    await expect(processRecord(sqsRecord('m1'), deliverer)).resolves.toBe('RETRY');
    expect(publishFatal).not.toHaveBeenCalled();
  });
});

describe('handler', () => {
  const context = { awsRequestId: 'req-1', callbackWaitsForEmptyEventLoop: true } as unknown as Context;

  it('reports only the messages to retry as batch item failures', async () => {
    mockDeliver
      .mockResolvedValueOnce('SENT')
      .mockRejectedValueOnce(new RetryableProcessingError('Notify down'))
      .mockRejectedValueOnce(new FatalEventError('bad'));
    const event = { Records: [sqsRecord('ok'), sqsRecord('retry'), sqsRecord('fatal')] } as SQSEvent;

    const result = await handler(event, context, () => undefined);

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'retry' }] });
    expect(context.callbackWaitsForEmptyEventLoop).toBe(false);
  });

  it('processes messages one at a time, in order', async () => {
    const order: string[] = [];
    mockDeliver.mockImplementation(async (message) => {
      order.push(message.reference);
      return 'SENT';
    });
    const records = ['a', 'b', 'c'].map((ref) => sqsRecord(ref, JSON.stringify({ ...VALID_MESSAGE, reference: ref })));

    await handler({ Records: records } as SQSEvent, context, () => undefined);

    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('returns no failures for an empty batch', async () => {
    await expect(handler({ Records: [] } as SQSEvent, context, () => undefined)).resolves.toEqual({ batchItemFailures: [] });
  });

  it('fails the whole batch, so every message is retried, when the configuration is invalid', async () => {
    jest.mocked(validateEnvironment).mockImplementationOnce(() => {
      throw new Error('Missing Notify API key config');
    });
    await expect(handler({ Records: [sqsRecord('m1')] } as SQSEvent, context, () => undefined)).rejects.toThrow(
      'Missing Notify API key config',
    );
    expect(mockDeliver).not.toHaveBeenCalled();
  });

  it('fails the whole batch when the database is unavailable', async () => {
    jest.mocked(getPool).mockRejectedValueOnce(new Error('connection refused'));
    await expect(handler({ Records: [sqsRecord('m1')] } as SQSEvent, context, () => undefined)).rejects.toThrow(
      'connection refused',
    );
  });
});
