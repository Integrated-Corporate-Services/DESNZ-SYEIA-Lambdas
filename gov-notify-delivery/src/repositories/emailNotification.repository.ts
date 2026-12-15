import type { Pool } from 'pg';
import { DELIVERY_DEFAULTS, EMAIL_STATUS } from '../constants';
import type { ClaimResult, EmailNotificationRow } from '../types';

export const EMAIL_NOTIFICATION_QUERIES = {
  FIND_BY_REFERENCE: `
    SELECT notification_id, client_reference, template_id, recipient_email, status, notify_id,
           personalisation, entity_id, failure_code, error_message
    FROM email_notifications
    WHERE client_reference = $1`,

  CLAIM_FOR_SENDING: `
    WITH current_row AS (
      SELECT notification_id, status AS previous_status, COALESCE(retry_count, 0) AS previous_attempts
      FROM email_notifications
      WHERE client_reference = $1
      FOR UPDATE
    )
    UPDATE email_notifications e
    SET status = '${EMAIL_STATUS.SENDING}',
        updated_at = NOW(),
        retry_count = COALESCE(e.retry_count, 0) + 1,
        error_message = NULL,
        failure_code = NULL
    FROM current_row
    WHERE e.notification_id = current_row.notification_id
      AND e.notify_id IS NULL
      AND (
        current_row.previous_status IS NULL
        OR current_row.previous_status IN (
          '${EMAIL_STATUS.PENDING}', '${EMAIL_STATUS.TEMPORARY_FAILURE}', '${EMAIL_STATUS.TECHNICAL_FAILURE}'
        )
        OR (current_row.previous_status = '${EMAIL_STATUS.SENDING}'
            AND e.updated_at < NOW() - make_interval(mins => $2))
      )
    RETURNING current_row.previous_status, current_row.previous_attempts`,

  MARK_SENT: `
    UPDATE email_notifications
    SET status = '${EMAIL_STATUS.SENDING}',
        notify_id = $2,
        provider_status = 'created',
        sent_at = NOW(),
        error_message = NULL,
        failure_code = NULL
    WHERE client_reference = $1
      AND notify_id IS NULL`,

  RECORD_PROBLEM: `
    UPDATE email_notifications
    SET error_message = $2,
        failure_code = $3
    WHERE client_reference = $1
<<<<<<< HEAD
      AND notify_id IS NULL
      AND (status IS NULL OR status <> '${EMAIL_STATUS.PERMANENT_FAILURE}')`,
=======
      AND notify_id IS NULL`,
>>>>>>> e96bc469b6cfdd5db9ae1da79ba5a92476f3c1d2

  RELEASE_FOR_RETRY: `
    UPDATE email_notifications
    SET status = '${EMAIL_STATUS.PENDING}',
        error_message = $2,
        failure_code = $3
    WHERE client_reference = $1
      AND notify_id IS NULL`,

  MARK_PERMANENT_FAILURE: `
    UPDATE email_notifications
    SET status = '${EMAIL_STATUS.PERMANENT_FAILURE}',
        error_message = $2,
        failure_code = $3,
        completed_at = NOW()
    WHERE client_reference = $1
      AND notify_id IS NULL`,
} as const;

function truncate(message: string): string {
  return message.slice(0, DELIVERY_DEFAULTS.ERROR_MESSAGE_MAX_LENGTH);
}

export function emailNotificationRepository(pool: Pool) {
  return {
    async findByReference(reference: string): Promise<EmailNotificationRow | null> {
      const { rows } = await pool.query<EmailNotificationRow>(EMAIL_NOTIFICATION_QUERIES.FIND_BY_REFERENCE, [reference]);
      return rows[0] ?? null;
    },

    async claimForSending(reference: string, claimTimeoutMinutes: number): Promise<ClaimResult | null> {
      const { rows } = await pool.query<{ previous_status: string | null; previous_attempts: number | string }>(
        EMAIL_NOTIFICATION_QUERIES.CLAIM_FOR_SENDING,
        [reference, claimTimeoutMinutes],
      );
      const row = rows[0];
      return row ? { previousStatus: row.previous_status, previousAttempts: Number(row.previous_attempts) } : null;
    },

    async markSent(reference: string, notifyId: string): Promise<void> {
      await pool.query(EMAIL_NOTIFICATION_QUERIES.MARK_SENT, [reference, notifyId]);
    },

    async recordProblem(reference: string, errorMessage: string, failureCode: string): Promise<void> {
      await pool.query(EMAIL_NOTIFICATION_QUERIES.RECORD_PROBLEM, [reference, truncate(errorMessage), failureCode]);
    },

    async releaseForRetry(reference: string, errorMessage: string, failureCode: string): Promise<void> {
      await pool.query(EMAIL_NOTIFICATION_QUERIES.RELEASE_FOR_RETRY, [reference, truncate(errorMessage), failureCode]);
    },

    async markPermanentFailure(reference: string, errorMessage: string, failureCode: string): Promise<void> {
      await pool.query(EMAIL_NOTIFICATION_QUERIES.MARK_PERMANENT_FAILURE, [
        reference,
        truncate(errorMessage),
        failureCode,
      ]);
    },
  };
}

export type EmailNotificationRepository = ReturnType<typeof emailNotificationRepository>;
