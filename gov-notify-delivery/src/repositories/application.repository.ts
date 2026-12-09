import type { Pool } from 'pg';
import type { ApplicationEligibility } from '../types';

export const APPLICATION_QUERIES = {
  FIND_SUBMISSION_ELIGIBILITY: `
    SELECT UPPER(a.status) AS status,
           EXISTS (
             SELECT 1 FROM payment p
             WHERE p.application_id = a.application_id AND LOWER(p.status) = 'success'
           ) AS has_successful_payment,
           EXISTS (
             SELECT 1 FROM payment p
             WHERE p.application_id = a.application_id AND LOWER(p.provider) = 'bacs'
           ) AS has_bank_transfer_payment
    FROM application a
    WHERE a.application_id = $1`,
} as const;

export function applicationRepository(pool: Pool) {
  return {
    async findSubmissionEligibility(applicationId: string): Promise<ApplicationEligibility | null> {
      const { rows } = await pool.query<{
        status: string;
        has_successful_payment: boolean;
        has_bank_transfer_payment: boolean;
      }>(APPLICATION_QUERIES.FIND_SUBMISSION_ELIGIBILITY, [applicationId]);
      const row = rows[0];
      if (!row) return null;
      return {
        status: row.status,
        hasSuccessfulPayment: row.has_successful_payment,
        hasBankTransferPayment: row.has_bank_transfer_payment,
      };
    },
  };
}

export type ApplicationRepository = ReturnType<typeof applicationRepository>;
