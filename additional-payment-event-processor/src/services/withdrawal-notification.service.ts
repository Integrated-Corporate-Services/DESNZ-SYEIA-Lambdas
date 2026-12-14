import type { PoolClient } from 'pg';
import { insertWithdrawalNotification, type ApplicantContact } from '../repositories/notification.repository';
import { createLogger } from '../util/logger';
import { auditDeliveredNotification } from './notification-audit.service';

const logger = createLogger('withdrawal-notification.service');

export interface WithdrawalNotificationInput {
  applicationId: string;
  requestId: string;
  desnzRef: string | null;
  contacts: ApplicantContact[];
  correlationId: string | null;
}

export async function sendWithdrawalNotification(client: PoolClient, input: WithdrawalNotificationInput): Promise<void> {
  const delivered = input.desnzRef
    ? await insertWithdrawalNotification(client, input.applicationId, input.requestId, input.desnzRef, input.contacts)
    : null;
  if (!delivered) {
    logger.info('Withdrawal bell notification skipped', {
      applicationId: input.applicationId,
      requestId: input.requestId,
      reason: !input.desnzRef ? 'no_desnz_ref' : 'no_active_applicant_contact',
    });
    return;
  }
  await auditDeliveredNotification(client, delivered, input);
}
