import type { SQSBatchResponse, SQSHandler, SQSRecord } from 'aws-lambda';
import { getPool, validateEnvironment } from './src/config/env.config';
import { FatalEventError } from './src/errors';
import { sqsRepository } from './src/repositories/sqs.repository';
import { createDefaultEmailDeliveryService } from './src/services/emailDelivery.service';
import type { DeliveryOutcome, NotifyEmailMessage } from './src/types';
import { createLogger } from './src/util/logger';
import { parseNotifyEmailMessage } from './src/validators/notifyEmailMessage.validator';

const logger = createLogger('handler');

export type RecordResult = 'DONE' | 'RETRY';

export interface EmailDeliverer {
  deliver(message: NotifyEmailMessage): Promise<DeliveryOutcome>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function processRecord(record: SQSRecord, deliverer: EmailDeliverer): Promise<RecordResult> {
  const messageId = record.messageId;
  const receiveCount = Number(record.attributes?.ApproximateReceiveCount ?? 1);
  let message: NotifyEmailMessage | undefined;

  try {
    message = parseNotifyEmailMessage(record.body);
    const outcome = await deliverer.deliver(message);
    logger.info('Email message processed', {
      messageId,
      reference: message.reference,
      correlationId: message.correlationId,
      outcome,
    });
    return 'DONE';
  } catch (error) {
    const context = {
      messageId,
      receiveCount,
      reference: message?.reference ?? null,
      correlationId: message?.correlationId ?? null,
      error: errorMessage(error),
    };

    if (error instanceof FatalEventError) {
      try {
        await sqsRepository.publishFatalMessage({
          reference: message?.reference ?? null,
          correlationId: message?.correlationId ?? null,
          reason: error.message,
          originalPayload: record.body,
        });
        logger.error('Email message cannot be processed; moved to the fatal queue', context);
        return 'DONE';
      } catch (publishError) {
        logger.error('Could not move the email message to the fatal queue; it will be retried', {
          ...context,
          publishError: errorMessage(publishError),
        });
        return 'RETRY';
      }
    }

    logger.warn('Email message will be retried', context);
    return 'RETRY';
  }
}

export const handler: SQSHandler = async (event, context): Promise<SQSBatchResponse> => {
  context.callbackWaitsForEmptyEventLoop = false;
  validateEnvironment();
  const pool = await getPool();
  const deliverer = createDefaultEmailDeliveryService(pool);

  const batchItemFailures: SQSBatchResponse['batchItemFailures'] = [];
  for (const record of event.Records) {
    const result = await processRecord(record, deliverer);
    if (result === 'RETRY') {
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  logger.info('Email delivery batch complete', {
    awsRequestId: context.awsRequestId,
    totalRecords: event.Records.length,
    retryRecords: batchItemFailures.length,
  });
  return { batchItemFailures };
};
