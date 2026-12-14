import { publishNotifyEmail } from '../repositories/notify-queue.repository';
import { createLogger } from '../util/logger';
import type { OutboundEmail } from './withdrawal-email.service';

const logger = createLogger('outbound-email.publisher');

export async function publishOutboundEmails(emails: OutboundEmail[]): Promise<void> {
  for (const { queueUrl, message } of emails) {
    await publishNotifyEmail(queueUrl, message);
    logger.info('Email queued for delivery', {
      reference: message.reference,
      entityId: message.entityId,
      templateName: message.templateName,
      correlationId: message.correlationId,
    });
  }
}
