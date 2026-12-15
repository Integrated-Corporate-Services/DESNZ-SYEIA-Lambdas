import type { Pool } from 'pg';
import * as notifyClient from '../clients/notify.client';
import type { NotifyErrorDetails } from '../clients/notify.client';
import {
  APPLICATION_STATUS_NOT_ELIGIBLE,
  DELIVERY_DEFAULTS,
  EMAIL_STATUS,
  FAILURE_CODE,
} from '../constants';
import { FatalEventError, RetryableProcessingError } from '../errors';
import { applicationRepository, type ApplicationRepository } from '../repositories/application.repository';
import {
  emailNotificationRepository,
  type EmailNotificationRepository,
} from '../repositories/emailNotification.repository';
import type {
  ApplicationEligibility,
  ClaimResult,
  DeliveryOutcome,
  EmailNotificationRow,
  NotifyEmailMessage,
} from '../types';
import { errorMessage, isPlainObject } from '../util/common';
import { createLogger } from '../util/logger';

const logger = createLogger('emailDelivery.service');

const AUTHENTICATION_FAILED = 403;
const NOTIFY_REJECTED_PREFIX = 'GOV.UK Notify rejected the email';

export interface NotifyGateway {
  sendEmail(templateId: string, emailAddress: string, personalisation: Record<string, unknown>, reference: string): Promise<string>;
  findEmailByReference(reference: string): Promise<string | null>;
  classifyNotifyError(error: unknown): NotifyErrorDetails;
}

export interface EmailDeliveryDependencies {
  emails: EmailNotificationRepository;
  applications: ApplicationRepository;
  notify: NotifyGateway;
  claimTimeoutMinutes?: number;
}

function normaliseEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function notEligibleReason(eligibility: ApplicationEligibility | null): string | null {
  if (!eligibility) return 'Application not found';
  if ((APPLICATION_STATUS_NOT_ELIGIBLE as readonly string[]).includes(eligibility.status)) {
    return `Application status is ${eligibility.status}`;
  }
  if (!eligibility.hasSuccessfulPayment && !eligibility.hasBankTransferPayment) {
    return 'Application has no successful card payment or bank transfer payment';
  }
  return null;
}

function mismatchedFields(message: NotifyEmailMessage, record: EmailNotificationRow): string[] {
  const mismatched: string[] = [];
  if (record.template_id !== message.templateId) mismatched.push('templateId');
  if (normaliseEmail(record.recipient_email) !== normaliseEmail(message.emailAddress)) mismatched.push('emailAddress');
  if (record.entity_id && record.entity_id !== message.entityId) mismatched.push('entityId');
  return mismatched;
}

function mayAlreadyBeSent(claim: ClaimResult): boolean {
  return claim.previousStatus === EMAIL_STATUS.SENDING || claim.previousAttempts > 0;
}

export function createEmailDeliveryService(deps: EmailDeliveryDependencies) {
  const claimTimeoutMinutes = deps.claimTimeoutMinutes ?? DELIVERY_DEFAULTS.CLAIM_TIMEOUT_MINUTES;

  async function releaseQuietly(reference: string, message: string): Promise<void> {
    try {
      await deps.emails.releaseForRetry(reference, message, FAILURE_CODE.TEMPORARY);
    } catch (error) {
      logger.error('Could not release the email record for retry; it will be reclaimed after the claim timeout', {
        reference,
        error: errorMessage(error),
      });
    }
  }

  async function rejectMismatchedMessage(message: NotifyEmailMessage, fields: string[]): Promise<never> {
    const reason = `Queue message does not match the email record: ${fields.join(', ')}`;
    try {
      await deps.emails.recordProblem(message.reference, reason, FAILURE_CODE.MESSAGE_MISMATCH);
    } catch (error) {
      logger.error('Could not record the mismatch on the email record', {
        reference: message.reference,
        error: errorMessage(error),
      });
    }
    throw new FatalEventError(reason);
  }

  async function sendThroughNotify(message: NotifyEmailMessage, record: EmailNotificationRow): Promise<string> {
    const personalisation = isPlainObject(record.personalisation) ? record.personalisation : message.personalisation;
    try {
      return await deps.notify.sendEmail(record.template_id, record.recipient_email, personalisation, message.reference);
    } catch (error) {
      const details = deps.notify.classifyNotifyError(error);
      if (details.kind === 'PERMANENT') {
        await deps.emails.markPermanentFailure(message.reference, details.message, FAILURE_CODE.PERMANENT);
        throw new FatalEventError(`${NOTIFY_REJECTED_PREFIX} (HTTP ${details.statusCode}): ${details.message}`);
      }
      if (details.statusCode === AUTHENTICATION_FAILED) {
        logger.error('GOV.UK Notify rejected the API key; check the Notify key configuration. Emails will retry and then wait on the DLQ for redrive', {
          reference: message.reference,
        });
      }
      await releaseQuietly(message.reference, details.message);
      throw new RetryableProcessingError(
        `GOV.UK Notify unavailable (HTTP ${details.statusCode ?? 'no response'}): ${details.message}`,
      );
    }
  }

  async function findEligibility(reference: string, applicationId: string): Promise<ApplicationEligibility | null> {
    try {
      return await deps.applications.findSubmissionEligibility(applicationId);
    } catch (error) {
      await releaseQuietly(reference, errorMessage(error));
      throw new RetryableProcessingError(`Could not check whether the application is eligible: ${errorMessage(error)}`);
    }
  }

  async function findAlreadySentId(reference: string): Promise<string | null> {
    try {
      return await deps.notify.findEmailByReference(reference);
    } catch (error) {
      const details = deps.notify.classifyNotifyError(error);
      await releaseQuietly(reference, details.message);
      throw new RetryableProcessingError(`Could not check GOV.UK Notify for an earlier send: ${details.message}`);
    }
  }

  async function deliver(message: NotifyEmailMessage): Promise<DeliveryOutcome> {
    const { reference, correlationId } = message;

    const record = await deps.emails.findByReference(reference);
    if (!record) {
      throw new FatalEventError('No email record found for this reference');
    }
    if (record.notify_id) {
      logger.info('Email already sent; nothing to do', { reference, correlationId });
      return 'ALREADY_SENT';
    }
    const rejectedByNotify =
      record.status === EMAIL_STATUS.PERMANENT_FAILURE && record.failure_code === FAILURE_CODE.PERMANENT;
    if (record.status === EMAIL_STATUS.PERMANENT_FAILURE && !rejectedByNotify) {
      logger.info('Email already marked as a permanent failure; nothing to do', { reference, correlationId });
      return 'ALREADY_FINAL';
    }
    const mismatched = mismatchedFields(message, record);
    if (mismatched.length > 0) {
      return rejectMismatchedMessage(message, mismatched);
    }
    if (rejectedByNotify) {
      throw new FatalEventError(`${NOTIFY_REJECTED_PREFIX}: ${record.error_message || 'no details were recorded'}`);
    }

    const claim = await deps.emails.claimForSending(reference, claimTimeoutMinutes);
    if (!claim) {
      throw new RetryableProcessingError('Email record could not be claimed; it is being sent elsewhere or is not ready');
    }

    if (mayAlreadyBeSent(claim)) {
      const existingId = await findAlreadySentId(reference);
      if (existingId) {
        await deps.emails.markSent(reference, existingId);
        logger.info('Email had already been accepted by GOV.UK Notify; recorded it', { reference, correlationId });
        return 'ALREADY_SENT';
      }
    }

    const reason = notEligibleReason(await findEligibility(reference, message.entityId));
    if (reason) {
      await deps.emails.markPermanentFailure(reference, reason, FAILURE_CODE.NOT_ELIGIBLE);
      logger.warn('Email not sent: application is not eligible', { reference, correlationId, reason });
      return 'NOT_ELIGIBLE';
    }

    const notifyId = await sendThroughNotify(message, record);
    try {
      await deps.emails.markSent(reference, notifyId);
    } catch (error) {
      throw new RetryableProcessingError(
        `Email sent but its record could not be updated; it will be reconciled on retry: ${errorMessage(error)}`,
      );
    }
    logger.info('Email sent through GOV.UK Notify', { reference, correlationId, notifyId });
    return 'SENT';
  }

  return { deliver };
}

export function createDefaultEmailDeliveryService(pool: Pool) {
  return createEmailDeliveryService({
    emails: emailNotificationRepository(pool),
    applications: applicationRepository(pool),
    notify: notifyClient,
  });
}
