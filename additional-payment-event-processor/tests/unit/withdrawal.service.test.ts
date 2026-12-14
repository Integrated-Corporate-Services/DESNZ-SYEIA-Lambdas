import type { PoolClient } from 'pg';
import { EventError } from '../../src/errors';
import { resumeWithdrawalEmail, withdrawAdditionalPaymentRequest } from '../../src/services/withdrawal.service';
import type { ParsedAdditionalPaymentWithdrawnEvent } from '../../src/types';

const APPLICATION_ID = '8d271e1c-a72e-40e6-8f2c-2b5dda633583';
const REQUEST_ID = '11111111-2222-4333-8444-555555555555';

interface FakeState {
  request: { request_id: string; application_id: string; status: string } | null;
  liveCardAttempt: boolean;
  emailInserted: boolean;
  pendingEmail: Record<string, unknown> | null;
}

function fakeClient(state: FakeState) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('FOR UPDATE')) return { rows: state.request ? [state.request] : [], rowCount: state.request ? 1 : 0 };
    if (sql.startsWith('SELECT request_id')) return { rows: state.request ? [{ request_id: state.request.request_id }] : [] };
    if (sql.includes('hasLiveCardAttempt')) return { rows: [{ hasLiveCardAttempt: state.liveCardAttempt }] };
    if (sql.startsWith('UPDATE additional_payment_request')) return { rows: [{ request_id: REQUEST_ID }], rowCount: 1 };
    if (sql.includes('FROM application a')) {
      return {
        rows: [
          {
            desnzRef: 'NWL01778',
            applicationType: 'NWL',
            userId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
            organisationId: 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee',
            email: 'contact@applicant.example',
            fullName: 'Alex Smith',
          },
        ],
      };
    }
    if (sql.startsWith('INSERT INTO in_app_notification_recipient')) {
      return { rows: [{ userId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', organisationId: 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee', newValues: {} }] };
    }
    if (sql.startsWith('INSERT INTO in_app_notification')) return { rows: [{ notification_id: 'notification-1' }] };
    if (sql.startsWith('INSERT INTO email_notifications')) return { rows: [], rowCount: state.emailInserted ? 1 : 0 };
    if (sql.includes('FROM email_notifications')) return { rows: state.pendingEmail ? [state.pendingEmail] : [] };
    return { rows: [], rowCount: 1 };
  });
  return { client: { query } as unknown as PoolClient, calls };
}

function event(applicantContactEmail: string | null = null): ParsedAdditionalPaymentWithdrawnEvent {
  return {
    sourceEventId: 'event-1',
    eventType: 'ADDITIONAL_PAYMENT_WITHDRAWN',
    schemaVersion: '1',
    applicationId: APPLICATION_ID,
    applicationType: 'NWL',
    correlationId: 'corr-1',
    caseId: '500001',
    createdById: null,
    createdDate: null,
    payload: {
      paymentRequestId: 'sf-request-1',
      paymentStatus: 'REQUEST_WITHDRAWN',
      withdrawnDate: '2026-09-15',
      applicantContactEmail,
    },
  };
}

const auditTypes = (calls: { sql: string; params: unknown[] }[]) =>
  calls.filter((call) => call.sql.startsWith('INSERT INTO audit_event')).map((call) => call.params[1]);

describe('withdrawAdditionalPaymentRequest', () => {
  const env = process.env;

  beforeEach(() => {
    process.env = {
      ...env,
      NOTIFY_DELIVERY_QUEUE_URL: 'https://sqs.example/notify',
      ADDITIONAL_PAYMENT_WITHDRAWN_TEMPLATE_ID: 'template-1',
      FRONTEND_URL: 'https://dev.example/',
    };
  });

  afterAll(() => {
    process.env = env;
  });

  it('withdraws a NOT_PAID request, adds the bell notification and queues the email', async () => {
    const { client, calls } = fakeClient({
      request: { request_id: REQUEST_ID, application_id: APPLICATION_ID, status: 'NOT_PAID' },
      liveCardAttempt: false,
      emailInserted: true,
      pendingEmail: null,
    });

    const outbound = await withdrawAdditionalPaymentRequest(client, event());

    expect(calls.some((call) => call.sql.startsWith('UPDATE additional_payment_request'))).toBe(true);
    expect(auditTypes(calls)).toEqual(['status_changed', 'notification_sent']);
    const notification = calls.find((call) => call.sql.startsWith('INSERT INTO in_app_notification\n'));
    expect(notification?.params.slice(0, 5)).toEqual([
      'ADDITIONAL_PAYMENT_WITHDRAWN',
      'Additional payment request withdrawn: NWL01778',
      'An additional payment request for your application has been withdrawn. View your Application Summary for details.',
      'additional_payment_request',
      REQUEST_ID,
    ]);
    expect(outbound).toHaveLength(1);
    expect(outbound[0].queueUrl).toBe('https://sqs.example/notify');
    expect(outbound[0].message).toMatchObject({
      schemaVersion: 1,
      channel: 'EMAIL',
      templateId: 'template-1',
      emailAddress: 'contact@applicant.example',
      reference: `additional-payment-withdrawn:${REQUEST_ID}`,
      entityType: 'application',
      entityId: APPLICATION_ID,
      personalisation: {
        applicant_full_name: 'Alex Smith',
        desnz_reference: 'NWL01778',
        application_summary_link: `https://dev.example/nwl/${APPLICATION_ID}/application-summary`,
        application_team_name: 'Necessary Wayleaves Team',
        application_team_email: 'necessarywayleaves@energysecurity.gov.uk',
      },
    });
  });

  it('sends the email to the applicantContactEmail from Salesforce when it is given', async () => {
    const { client } = fakeClient({
      request: { request_id: REQUEST_ID, application_id: APPLICATION_ID, status: 'NOT_PAID' },
      liveCardAttempt: false,
      emailInserted: true,
      pendingEmail: null,
    });

    const outbound = await withdrawAdditionalPaymentRequest(client, event('alex.smith@applicant.co.uk'));

    expect(outbound[0].message.emailAddress).toBe('alex.smith@applicant.co.uk');
    expect(outbound[0].message).not.toHaveProperty('userId');
  });

  it('links the email to the account contact and reuses a UUID correlation id from the event', async () => {
    const { client } = fakeClient({
      request: { request_id: REQUEST_ID, application_id: APPLICATION_ID, status: 'NOT_PAID' },
      liveCardAttempt: false,
      emailInserted: true,
      pendingEmail: null,
    });
    const correlationId = '77777777-2222-4333-8444-555555555555';

    const outbound = await withdrawAdditionalPaymentRequest(client, { ...event(), correlationId });

    expect(outbound[0].message).toMatchObject({ userId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', correlationId });
  });

  it.each([
    ['PROCESSING', false],
    ['PAID', false],
    ['WITHDRAWN', false],
    ['NOT_PAID', true],
  ])('ignores the withdrawal and audits it when the request is %s (live card attempt: %s)', async (status, liveCardAttempt) => {
    const { client, calls } = fakeClient({
      request: { request_id: REQUEST_ID, application_id: APPLICATION_ID, status },
      liveCardAttempt,
      emailInserted: true,
      pendingEmail: null,
    });

    const outbound = await withdrawAdditionalPaymentRequest(client, event());

    expect(outbound).toEqual([]);
    expect(calls.some((call) => call.sql.startsWith('UPDATE additional_payment_request'))).toBe(false);
    expect(calls.some((call) => call.sql.startsWith('INSERT INTO in_app_notification'))).toBe(false);
    expect(auditTypes(calls)).toEqual(['withdrawal_ignored']);
    const audit = calls.find((call) => call.sql.startsWith('INSERT INTO audit_event'));
    expect(audit?.params[10]).toBe('cancelled');
  });

  it('throws a retryable error when no request matches', async () => {
    const { client } = fakeClient({ request: null, liveCardAttempt: false, emailInserted: true, pendingEmail: null });

    await expect(withdrawAdditionalPaymentRequest(client, event())).rejects.toMatchObject({
      code: 'ADDITIONAL_PAYMENT_REQUEST_NOT_FOUND',
      retryable: true,
    });
    await expect(withdrawAdditionalPaymentRequest(client, event())).rejects.toBeInstanceOf(EventError);
  });

  it('withdraws and notifies but queues no email when the email settings are missing', async () => {
    delete process.env.ADDITIONAL_PAYMENT_WITHDRAWN_TEMPLATE_ID;
    const { client, calls } = fakeClient({
      request: { request_id: REQUEST_ID, application_id: APPLICATION_ID, status: 'NOT_PAID' },
      liveCardAttempt: false,
      emailInserted: true,
      pendingEmail: null,
    });

    const outbound = await withdrawAdditionalPaymentRequest(client, event());

    expect(outbound).toEqual([]);
    expect(calls.some((call) => call.sql.startsWith('INSERT INTO email_notifications'))).toBe(false);
    expect(auditTypes(calls)).toEqual(['status_changed', 'notification_sent']);
  });

  it('queues nothing new when the email row already exists', async () => {
    const { client } = fakeClient({
      request: { request_id: REQUEST_ID, application_id: APPLICATION_ID, status: 'NOT_PAID' },
      liveCardAttempt: false,
      emailInserted: false,
      pendingEmail: null,
    });

    expect(await withdrawAdditionalPaymentRequest(client, event())).toEqual([]);
  });
});

describe('resumeWithdrawalEmail', () => {
  const env = process.env;

  beforeEach(() => {
    process.env = { ...env, NOTIFY_DELIVERY_QUEUE_URL: 'https://sqs.example/notify' };
  });

  afterAll(() => {
    process.env = env;
  });

  it('re-sends a withdrawal email that is still pending', async () => {
    const { client } = fakeClient({
      request: { request_id: REQUEST_ID, application_id: APPLICATION_ID, status: 'WITHDRAWN' },
      liveCardAttempt: false,
      emailInserted: false,
      pendingEmail: {
        client_reference: `additional-payment-withdrawn:${REQUEST_ID}`,
        template_id: 'template-1',
        template_name: 'additional_payment_request_withdrawn',
        recipient_email: 'contact@applicant.example',
        purpose_code: 'PAYMENT',
        entity_type: 'application',
        entity_id: APPLICATION_ID,
        user_id: null,
        correlation_id: '99999999-2222-4333-8444-555555555555',
        personalisation: { desnz_reference: 'NWL01778' },
        requested_at: new Date('2026-09-15T14:30:00.000Z'),
      },
    });

    const outbound = await resumeWithdrawalEmail(client, event());

    expect(outbound).toHaveLength(1);
    expect(outbound[0].message).toMatchObject({
      reference: `additional-payment-withdrawn:${REQUEST_ID}`,
      correlationId: '99999999-2222-4333-8444-555555555555',
      requestedAt: '2026-09-15T14:30:00.000Z',
    });
    expect(outbound[0].message).not.toHaveProperty('userId');
  });

  it('re-sends nothing when no email is pending', async () => {
    const { client } = fakeClient({
      request: { request_id: REQUEST_ID, application_id: APPLICATION_ID, status: 'WITHDRAWN' },
      liveCardAttempt: false,
      emailInserted: false,
      pendingEmail: null,
    });

    expect(await resumeWithdrawalEmail(client, event())).toEqual([]);
  });
});
