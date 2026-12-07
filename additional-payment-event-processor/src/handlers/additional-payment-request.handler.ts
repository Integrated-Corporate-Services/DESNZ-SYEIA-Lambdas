import type { PoolClient } from 'pg';
import { insertAuditEvent } from '../repositories/audit.repository';
import { createAdditionalPaymentRequest } from '../repositories/additional-payment-request.repository';
import { notifyAdditionalPaymentRequest } from '../repositories/notification.repository';
import type { ParsedAdditionalPaymentRequestEvent } from '../types';

export async function handleAdditionalPaymentRequest(
  client: PoolClient,
  event: ParsedAdditionalPaymentRequestEvent,
): Promise<void> {
  const { applicationId, payload, correlationId } = event;
  const requestId = await createAdditionalPaymentRequest(client, applicationId, payload);
  if (!requestId) return;

  // Audit writes are not best-effort: a failure rolls the event back so it is retried.
  await insertAuditEvent(client, {
    eventCategory: 'data_access',
    eventType: 'data.created',
    action: 'create',
    resourceType: 'additional_payment_request',
    resourceId: requestId,
    parentResourceType: 'application',
    parentResourceId: applicationId,
    correlationId,
    metadata: {
      salesforceRequestId: payload.paymentRequestId,
      recipientType: payload.recipientType,
      amountPayable: payload.amountPayable,
      currency: payload.currency,
      sourceEventId: event.sourceEventId,
      caseId: event.caseId,
      applicationType: event.applicationType,
    },
  });

  // A notification failure also rolls back the request and inbox row, so the event is retried rather than committed undelivered.
  const delivered = await notifyAdditionalPaymentRequest(client, applicationId, requestId);
  for (const recipient of delivered?.recipients ?? []) {
    await insertAuditEvent(client, {
      eventCategory: 'notification',
      eventType: 'notification_sent',
      action: 'create',
      resourceType: 'notification',
      resourceId: delivered!.notificationId,
      parentResourceType: 'application',
      parentResourceId: applicationId,
      subjectId: recipient.userId,
      correlationId,
      newValues: recipient.newValues,
      metadata: {
        channel: 'in_app',
        notification_type: delivered!.type,
        reference_type: delivered!.referenceType,
        reference_id: requestId,
        organisation_id: recipient.organisationId,
      },
    });
  }
}
