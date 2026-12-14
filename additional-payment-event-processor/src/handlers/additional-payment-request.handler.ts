import type { PoolClient } from 'pg';
import { insertAuditEvent } from '../repositories/audit.repository';
import { createAdditionalPaymentRequest } from '../repositories/additional-payment-request.repository';
import { notifyAdditionalPaymentRequest } from '../repositories/notification.repository';
import { auditDeliveredNotification } from '../services/notification-audit.service';
import type { ParsedAdditionalPaymentRequestEvent } from '../types';

export async function handleAdditionalPaymentRequest(
  client: PoolClient,
  event: ParsedAdditionalPaymentRequestEvent,
): Promise<void> {
  const { applicationId, payload, correlationId } = event;
  const requestId = await createAdditionalPaymentRequest(client, applicationId, payload);
  if (!requestId) return;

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

  const delivered = await notifyAdditionalPaymentRequest(client, applicationId, requestId);
  if (delivered) {
    await auditDeliveredNotification(client, delivered, { applicationId, requestId, correlationId });
  }
}
