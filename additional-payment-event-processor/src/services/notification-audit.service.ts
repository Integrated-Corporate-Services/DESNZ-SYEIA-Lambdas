import type { PoolClient } from 'pg';
import { insertAuditEvent } from '../repositories/audit.repository';
import type { DeliveredNotification } from '../repositories/notification.repository';

export interface NotificationAuditContext {
  applicationId: string;
  requestId: string;
  correlationId: string | null;
}

export async function auditDeliveredNotification(
  client: PoolClient,
  delivered: DeliveredNotification,
  context: NotificationAuditContext,
): Promise<void> {
  for (const recipient of delivered.recipients) {
    await insertAuditEvent(client, {
      eventCategory: 'notification',
      eventType: 'notification_sent',
      action: 'create',
      resourceType: 'notification',
      resourceId: delivered.notificationId,
      parentResourceType: 'application',
      parentResourceId: context.applicationId,
      subjectId: recipient.userId,
      correlationId: context.correlationId,
      newValues: recipient.newValues,
      metadata: {
        channel: 'in_app',
        notification_type: delivered.type,
        reference_type: delivered.referenceType,
        reference_id: context.requestId,
        organisation_id: recipient.organisationId,
      },
    });
  }
}
