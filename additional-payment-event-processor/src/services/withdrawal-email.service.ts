import { randomUUID } from 'crypto';
import type { PoolClient } from 'pg';
import { getNotifyDeliveryQueueUrl, getWithdrawalEmailConfig } from '../config/notify.config';
import { APPLICATION_SUMMARY_PATH, APPLICATION_TEAMS, WITHDRAWAL_EMAIL } from '../constants/withdrawal.constants';
import { findPendingEmail, insertPendingEmail, type PendingEmail } from '../repositories/email-notification.repository';
import type { ApplicantContact } from '../repositories/notification.repository';
import type { NotifyEmailMessage } from '../types';
import { createLogger } from '../util/logger';
import { buildNotifyEmailMessage } from './notify-email-message.builder';

const logger = createLogger('withdrawal-email.service');

export interface OutboundEmail {
  queueUrl: string;
  message: NotifyEmailMessage;
}

export interface WithdrawalEmailInput {
  applicationId: string;
  requestId: string;
  desnzRef: string | null;
  contacts: ApplicantContact[];
  payloadEmail: string | null;
  correlationId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function emailCorrelationId(correlationId: string | null): string {
  return correlationId && UUID.test(correlationId) ? correlationId : randomUUID();
}

function recipient(input: WithdrawalEmailInput): { emailAddress: string; userId: string | null } | null {
  if (input.payloadEmail) {
    return { emailAddress: input.payloadEmail, userId: null };
  }
  const contact = input.contacts.find((row) => row.email);
  return contact?.email ? { emailAddress: contact.email, userId: contact.userId } : null;
}

function summaryLink(frontendUrl: string, applicationId: string, basePath: string): string {
  return `${frontendUrl}${basePath}/${applicationId}/${APPLICATION_SUMMARY_PATH}`;
}

export async function queueWithdrawalEmail(client: PoolClient, input: WithdrawalEmailInput): Promise<OutboundEmail[]> {
  const context = { applicationId: input.applicationId, requestId: input.requestId };
  const config = getWithdrawalEmailConfig();
  if (!config) {
    logger.error('Withdrawal email not queued: NOTIFY_DELIVERY_QUEUE_URL, ADDITIONAL_PAYMENT_WITHDRAWN_TEMPLATE_ID or FRONTEND_URL is not set', context);
    return [];
  }

  const team = APPLICATION_TEAMS[input.contacts[0]?.applicationType ?? ''];
  const to = recipient(input);
  if (!input.desnzRef || !team || !to) {
    logger.warn('Withdrawal email not queued', {
      ...context,
      reason: !input.desnzRef ? 'no_desnz_ref' : !team ? 'unknown_application_type' : 'no_contact_email',
    });
    return [];
  }

  const email: PendingEmail = {
    reference: WITHDRAWAL_EMAIL.reference(input.requestId),
    templateId: config.templateId,
    templateName: WITHDRAWAL_EMAIL.TEMPLATE_NAME,
    emailAddress: to.emailAddress,
    purposeCode: WITHDRAWAL_EMAIL.PURPOSE_CODE,
    entityType: WITHDRAWAL_EMAIL.ENTITY_TYPE,
    entityId: input.applicationId,
    userId: to.userId,
    correlationId: emailCorrelationId(input.correlationId),
    personalisation: {
      applicant_full_name: input.contacts.find((row) => row.fullName)?.fullName ?? WITHDRAWAL_EMAIL.DEFAULT_APPLICANT_NAME,
      desnz_reference: input.desnzRef,
      application_summary_link: summaryLink(config.frontendUrl, input.applicationId, team.summaryBasePath),
      application_team_name: team.name,
      application_team_email: team.email,
    },
    requestedAt: new Date(),
  };

  const inserted = await insertPendingEmail(client, email);
  if (!inserted) {
    logger.info('Withdrawal email already recorded; it is sent from the existing record', context);
    return [];
  }
  return [{ queueUrl: config.queueUrl, message: buildNotifyEmailMessage(email) }];
}

export async function findWithdrawalEmailToResend(client: PoolClient, requestId: string): Promise<OutboundEmail[]> {
  const queueUrl = getNotifyDeliveryQueueUrl();
  if (!queueUrl) return [];
  const pending = await findPendingEmail(client, WITHDRAWAL_EMAIL.reference(requestId));
  return pending ? [{ queueUrl, message: buildNotifyEmailMessage(pending) }] : [];
}
