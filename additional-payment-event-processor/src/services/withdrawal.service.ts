import type { PoolClient } from 'pg';
import { REQUEST_STATUS } from '../constants/withdrawal.constants';
import { EventError } from '../errors';
import {
  findRequestForUpdate,
  findRequestId,
  hasLiveCardAttempt,
  markRequestWithdrawn,
} from '../repositories/additional-payment-request.repository';
import { insertAuditEvent } from '../repositories/audit.repository';
import { findApplicantContacts } from '../repositories/notification.repository';
import type { ParsedAdditionalPaymentWithdrawnEvent } from '../types';
import { createLogger } from '../util/logger';
import { findWithdrawalEmailToResend, queueWithdrawalEmail, type OutboundEmail } from './withdrawal-email.service';
import { sendWithdrawalNotification } from './withdrawal-notification.service';

const logger = createLogger('withdrawal.service');

function auditMetadata(event: ParsedAdditionalPaymentWithdrawnEvent): Record<string, unknown> {
  return {
    salesforceRequestId: event.payload.paymentRequestId,
    withdrawnDate: event.payload.withdrawnDate,
    sourceEventId: event.sourceEventId,
    caseId: event.caseId,
    applicationType: event.applicationType,
  };
}

export async function withdrawAdditionalPaymentRequest(
  client: PoolClient,
  event: ParsedAdditionalPaymentWithdrawnEvent,
): Promise<OutboundEmail[]> {
  const { applicationId, correlationId } = event;
  const request = await findRequestForUpdate(client, event.payload.paymentRequestId, applicationId);
  if (!request) {
    throw new EventError(
      'No additional payment request matches this paymentRequestId and application',
      'ADDITIONAL_PAYMENT_REQUEST_NOT_FOUND',
      true,
    );
  }

  const liveCardAttempt = request.status === REQUEST_STATUS.NOT_PAID && (await hasLiveCardAttempt(client, request.requestId));
  if (request.status !== REQUEST_STATUS.NOT_PAID || liveCardAttempt) {
    await insertAuditEvent(client, {
      eventCategory: 'data_access',
      eventType: 'withdrawal_ignored',
      action: 'update',
      outcome: 'cancelled',
      resourceType: 'additional_payment_request',
      resourceId: request.requestId,
      parentResourceType: 'application',
      parentResourceId: applicationId,
      correlationId,
      metadata: { ...auditMetadata(event), status: request.status, hasLiveCardAttempt: liveCardAttempt },
    });
    logger.info('Withdrawal ignored', {
      applicationId,
      requestId: request.requestId,
      status: request.status,
      hasLiveCardAttempt: liveCardAttempt,
    });
    return [];
  }

  await markRequestWithdrawn(client, request.requestId);
  await insertAuditEvent(client, {
    eventCategory: 'data_access',
    eventType: 'status_changed',
    action: 'update',
    resourceType: 'additional_payment_request',
    resourceId: request.requestId,
    parentResourceType: 'application',
    parentResourceId: applicationId,
    correlationId,
    previousValues: { status: REQUEST_STATUS.NOT_PAID },
    newValues: { status: REQUEST_STATUS.WITHDRAWN },
    changeSummary: { fields_updated: ['status'] },
    metadata: auditMetadata(event),
  });

  const contacts = await findApplicantContacts(client, applicationId);
  const desnzRef = contacts[0]?.desnzRef?.trim() || null;
  await sendWithdrawalNotification(client, { applicationId, requestId: request.requestId, desnzRef, contacts, correlationId });
  return queueWithdrawalEmail(client, {
    applicationId,
    requestId: request.requestId,
    desnzRef,
    contacts,
    payloadEmail: event.payload.applicantContactEmail,
    correlationId,
  });
}

export async function resumeWithdrawalEmail(
  client: PoolClient,
  event: ParsedAdditionalPaymentWithdrawnEvent,
): Promise<OutboundEmail[]> {
  const requestId = await findRequestId(client, event.payload.paymentRequestId, event.applicationId);
  return requestId ? findWithdrawalEmailToResend(client, requestId) : [];
}
