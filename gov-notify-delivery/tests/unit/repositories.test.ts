import type { Pool } from 'pg';
import { APPLICATION_QUERIES, applicationRepository } from '../../src/repositories/application.repository';
import {
  EMAIL_NOTIFICATION_QUERIES,
  emailNotificationRepository,
} from '../../src/repositories/emailNotification.repository';

function fakePool(rows: unknown[] = []) {
  const query = jest.fn().mockResolvedValue({ rows });
  return { pool: { query } as unknown as Pool, query };
}

function normalised(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}

describe('emailNotificationRepository', () => {
  it('finds the record by reference', async () => {
    const row = { notification_id: 'record-1', client_reference: 'ref-1' };
    const { pool, query } = fakePool([row]);

    await expect(emailNotificationRepository(pool).findByReference('ref-1')).resolves.toEqual(row);
    expect(query).toHaveBeenCalledWith(EMAIL_NOTIFICATION_QUERIES.FIND_BY_REFERENCE, ['ref-1']);
  });

  it('returns null when there is no record', async () => {
    const { pool } = fakePool([]);
    await expect(emailNotificationRepository(pool).findByReference('ref-1')).resolves.toBeNull();
  });

  it('returns the claim with the status the record had before it', async () => {
    const { pool, query } = fakePool([{ previous_status: 'pending', previous_attempts: '2' }]);

    await expect(emailNotificationRepository(pool).claimForSending('ref-1', 5)).resolves.toEqual({
      previousStatus: 'pending',
      previousAttempts: 2,
    });
    expect(query).toHaveBeenCalledWith(EMAIL_NOTIFICATION_QUERIES.CLAIM_FOR_SENDING, ['ref-1', 5]);
  });

  it('returns null when the record could not be claimed', async () => {
    const { pool } = fakePool([]);
    await expect(emailNotificationRepository(pool).claimForSending('ref-1', 5)).resolves.toBeNull();
  });

  it('records a problem without changing the status', async () => {
    const { pool, query } = fakePool();
    await emailNotificationRepository(pool).recordProblem('ref-1', 'y'.repeat(900), 'MESSAGE_MISMATCH');
    expect(query).toHaveBeenCalledWith(EMAIL_NOTIFICATION_QUERIES.RECORD_PROBLEM, ['ref-1', 'y'.repeat(500), 'MESSAGE_MISMATCH']);
    expect(normalised(EMAIL_NOTIFICATION_QUERIES.RECORD_PROBLEM)).not.toMatch(/SET[^]*status\s*=/i);
  });

  it('never overwrites a permanent failure when recording a problem', () => {
    expect(normalised(EMAIL_NOTIFICATION_QUERIES.RECORD_PROBLEM)).toContain(
      "AND (status IS NULL OR status <> 'permanent-failure')",
    );
  });

  it('records the Notify id when the email is sent', async () => {
    const { pool, query } = fakePool();
    await emailNotificationRepository(pool).markSent('ref-1', 'notify-1');
    expect(query).toHaveBeenCalledWith(EMAIL_NOTIFICATION_QUERIES.MARK_SENT, ['ref-1', 'notify-1']);
  });

  it.each([
    ['releaseForRetry', EMAIL_NOTIFICATION_QUERIES.RELEASE_FOR_RETRY],
    ['markPermanentFailure', EMAIL_NOTIFICATION_QUERIES.MARK_PERMANENT_FAILURE],
  ] as const)('%s stores the reason, cut to 500 characters, and the failure code', async (method, sql) => {
    const { pool, query } = fakePool();
    await emailNotificationRepository(pool)[method]('ref-1', 'x'.repeat(1_000), 'CODE');
    expect(query).toHaveBeenCalledWith(sql, ['ref-1', 'x'.repeat(500), 'CODE']);
  });

  describe('SQL guards', () => {
    const claim = normalised(EMAIL_NOTIFICATION_QUERIES.CLAIM_FOR_SENDING);

    it('claims only a record that has not been sent', () => {
      expect(claim).toContain('AND e.notify_id IS NULL');
    });

    it('claims a pending, failed-before-Notify or status-less record, or a sending record only after the claim timeout', () => {
      expect(claim).toContain('current_row.previous_status IS NULL');
      expect(claim).toContain("current_row.previous_status IN ( 'pending', 'temporary-failure', 'technical-failure' )");
      expect(claim).toContain("current_row.previous_status = 'sending' AND e.updated_at < NOW() - make_interval(mins => $2)");
    });

    it('locks the row while claiming, so two invocations cannot both claim it', () => {
      expect(claim).toContain('FOR UPDATE');
    });

    it('counts each claim as an attempt and returns how many there were before', () => {
      expect(claim).toContain('retry_count = COALESCE(e.retry_count, 0) + 1');
      expect(claim).toContain('COALESCE(retry_count, 0) AS previous_attempts');
    });

    it.each([
      ['MARK_SENT', EMAIL_NOTIFICATION_QUERIES.MARK_SENT],
      ['RECORD_PROBLEM', EMAIL_NOTIFICATION_QUERIES.RECORD_PROBLEM],
      ['RELEASE_FOR_RETRY', EMAIL_NOTIFICATION_QUERIES.RELEASE_FOR_RETRY],
      ['MARK_PERMANENT_FAILURE', EMAIL_NOTIFICATION_QUERIES.MARK_PERMANENT_FAILURE],
    ])('%s never changes a record that Notify has already accepted', (_name, sql) => {
      expect(normalised(sql)).toContain('AND notify_id IS NULL');
    });

    it('stores the statuses the email_notifications check constraint allows', () => {
      const allowed = ['pending', 'sending', 'delivered', 'permanent-failure', 'temporary-failure', 'technical-failure'];
      const used = Object.values(EMAIL_NOTIFICATION_QUERIES)
        .join(' ')
        .match(/(?<![a-z_])status = '([a-z-]+)'/g)
        ?.map((match) => match.replace(/status = '|'/g, ''));
      expect(used?.length).toBeGreaterThan(0);
      expect(used?.every((status) => allowed.includes(status))).toBe(true);
    });
  });
});

describe('applicationRepository', () => {
  it('maps the eligibility row', async () => {
    const { pool, query } = fakePool([{ status: 'SUBMITTED', has_successful_payment: true, has_bank_transfer_payment: false }]);

    await expect(applicationRepository(pool).findSubmissionEligibility('app-1')).resolves.toEqual({
      status: 'SUBMITTED',
      hasSuccessfulPayment: true,
      hasBankTransferPayment: false,
    });
    expect(query).toHaveBeenCalledWith(APPLICATION_QUERIES.FIND_SUBMISSION_ELIGIBILITY, ['app-1']);
  });

  it('returns null when the application does not exist', async () => {
    const { pool } = fakePool([]);
    await expect(applicationRepository(pool).findSubmissionEligibility('app-1')).resolves.toBeNull();
  });

  it('treats success, completed, confirmed, captured and settled as a successful payment, ignoring case', () => {
    const sql = normalised(APPLICATION_QUERIES.FIND_SUBMISSION_ELIGIBILITY);
    expect(sql).toContain('UPPER(a.status)');
    expect(sql).toContain("LOWER(p.status) IN ('success', 'completed', 'confirmed', 'captured', 'settled')");
  });

  it('treats bacs and bank_transfer as bank transfer, but not when failed, cancelled, refunded or expired', () => {
    const sql = normalised(APPLICATION_QUERIES.FIND_SUBMISSION_ELIGIBILITY);
    expect(sql).toContain("LOWER(p.provider) IN ('bacs', 'bank_transfer')");
    expect(sql).toContain("LOWER(COALESCE(p.status, '')) NOT IN ('failed', 'cancelled', 'refunded', 'expired')");
  });
});
