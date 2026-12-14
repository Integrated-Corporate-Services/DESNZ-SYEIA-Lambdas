import type { Context, SQSEvent } from 'aws-lambda';

const order: string[] = [];
const client = {
  query: jest.fn(async (sql: string) => {
    order.push(sql);
    return { rows: [], rowCount: 1 };
  }),
  release: jest.fn(),
};

jest.mock('../../src/config/env.config', () => ({
  validateEnvironment: jest.fn(),
  getPool: jest.fn(async () => ({ connect: async () => client })),
}));
jest.mock('../../src/validation/event-parser', () => ({
  parseSqsMessage: jest.fn(() => ({ sourceEventId: 'event-1', eventType: 'ADDITIONAL_PAYMENT_WITHDRAWN', applicationId: 'app-1' })),
}));
jest.mock('../../src/repositories/integration-inbox.repository', () => ({
  registerInboxEvent: jest.fn(),
  markInboxProcessed: jest.fn(async () => undefined),
}));
jest.mock('../../src/routing/event.router', () => ({
  routeEvent: jest.fn(),
  resumePendingEmails: jest.fn(),
}));
jest.mock('../../src/services/outbound-email.publisher', () => ({
  publishOutboundEmails: jest.fn(),
}));

import { handler } from '../../handler';
import { registerInboxEvent } from '../../src/repositories/integration-inbox.repository';
import { resumePendingEmails, routeEvent } from '../../src/routing/event.router';
import { publishOutboundEmails } from '../../src/services/outbound-email.publisher';

const outbound = [{ queueUrl: 'https://sqs.example/notify', message: { reference: 'additional-payment-withdrawn:r1' } }];
const sqsEvent = { Records: [{ messageId: 'm1', body: '{}' }] } as unknown as SQSEvent;
const context = { awsRequestId: 'req', functionName: 'fn', functionVersion: '1' } as Context;

async function run() {
  return (handler as unknown as (e: SQSEvent, c: Context) => Promise<{ batchItemFailures: { itemIdentifier: string }[] }>)(
    sqsEvent,
    context,
  );
}

describe('handler', () => {
  beforeEach(() => {
    order.length = 0;
    (publishOutboundEmails as jest.Mock).mockImplementation(async () => {
      order.push('PUBLISH');
    });
  });

  it('publishes the withdrawal email only after the transaction commits', async () => {
    (registerInboxEvent as jest.Mock).mockResolvedValue(true);
    (routeEvent as jest.Mock).mockResolvedValue(outbound);

    const result = await run();

    expect(result.batchItemFailures).toEqual([]);
    expect(publishOutboundEmails).toHaveBeenCalledWith(outbound);
    expect(order).toEqual(['BEGIN', 'COMMIT', 'PUBLISH']);
  });

  it('re-sends a pending email when the event is a duplicate', async () => {
    (registerInboxEvent as jest.Mock).mockResolvedValue(false);
    (resumePendingEmails as jest.Mock).mockResolvedValue(outbound);

    const result = await run();

    expect(result.batchItemFailures).toEqual([]);
    expect(routeEvent).not.toHaveBeenCalled();
    expect(order).toEqual(['BEGIN', 'ROLLBACK', 'PUBLISH']);
  });

  it('marks the record for retry when the email cannot be published', async () => {
    (registerInboxEvent as jest.Mock).mockResolvedValue(true);
    (routeEvent as jest.Mock).mockResolvedValue(outbound);
    (publishOutboundEmails as jest.Mock).mockRejectedValue(new Error('SQS unavailable'));

    const result = await run();

    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
    expect(order).toEqual(['BEGIN', 'COMMIT']);
  });
});
