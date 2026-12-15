import type { PendingEmail } from '../repositories/email-notification.repository';
import type { NotifyEmailMessage } from '../types';

export function buildNotifyEmailMessage(email: PendingEmail): NotifyEmailMessage {
  return {
    schemaVersion: 1,
    channel: 'EMAIL',
    templateId: email.templateId,
    templateName: email.templateName,
    emailAddress: email.emailAddress,
    personalisation: email.personalisation,
    reference: email.reference,
    purposeCode: email.purposeCode,
    entityType: email.entityType,
    entityId: email.entityId,
    ...(email.userId ? { userId: email.userId } : {}),
    correlationId: email.correlationId,
    requestedAt: email.requestedAt.toISOString(),
  };
}
