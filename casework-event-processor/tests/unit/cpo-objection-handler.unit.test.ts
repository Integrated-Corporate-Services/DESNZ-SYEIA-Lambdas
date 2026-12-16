import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import type { Pool, PoolClient } from 'pg';

jest.mock('../../src/config/env.config', () => ({
  getPool: jest.fn(),
  validateEnvironment: jest.fn(),
}));

import { getPool } from '../../src/config/env.config';
import { handler } from '../../handler';
import { parseSqsMessage } from '../../src/validation/event-parser';

const invoke = handler as unknown as (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>;

const APPLICATION_ID = '31c64c8c-560b-4836-8988-367636d53bfd';
const parserConfig = { detailType: 'Casework_Event__e', sourcePrefix: 'aws.partner/salesforce.com/' };

function body(eventType: string, payload: Record<string, unknown>, detail: Record<string, unknown> = {}): string {
  return JSON.stringify({
    source: 'aws.partner/salesforce.com/example',
    'detail-type': 'Casework_Event__e',
    id: 'sf-event-9',
    detail: {
      payload: {
        Event_Type__c: eventType,
        Schema_Version__c: '1',
        Application_Id__c: APPLICATION_ID,
        Application_Type__c: 'CPO',
        Correlation_Id__c: 'CORR-9',
        Case_Id__c: '500009',
        CreatedById: '005Ae00000LSGkEIAX',
        CreatedDate: '2026-12-15T10:00:00.000Z',
        Payload__c: JSON.stringify(payload),
        ...detail,
      },
    },
  });
}

const objectionPayload = {
  salesforceObjectionId: 'a0X8d00000Abc12EAB',
  source: 'LETTER',
  dateSubmitted: '2026-12-14',
  objectorType: 'myself',
  contact: {
    name: 'Ann Lee',
    email: null,
    organisationName: null,
    address: { line1: '4 Mill Row', line2: null, townCity: 'Northtown', county: null, postcode: 'NT4 1AA' },
  },
  objectionSummary: 'I object to the access route.',
};

const withdrawalPayload = {
  salesforceWithdrawalId: 'a0Y8d00000Xyz34EAB',
  objectionReference: 'OBJ-000002',
  source: 'EMAIL',
  dateSubmitted: '2026-12-15',
  reason: 'Agreed terms with the applicant.',
};

const sqsEvent = (messageBody: string): SQSEvent => ({ Records: [{ messageId: 'msg-9', body: messageBody } as SQSRecord] });
const lambdaContext = () => ({ awsRequestId: 'request-9', functionName: 'casework-event-processor', functionVersion: '1' }) as Context;

describe('casework event processor: CPO objections recorded in Salesforce (SYEIA-2614)', () => {
  const query = jest.fn();
  const release = jest.fn();
  let rows: Record<string, unknown[]>;

  const sqlCalls = () => query.mock.calls.map(([sql]) => String(sql).replace(/\s+/g, ' ').trim());
  const callWith = (start: string) => query.mock.calls.find(([sql]) => String(sql).startsWith(start));

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.EVENT_DETAIL_TYPE = parserConfig.detailType;
    process.env.EVENT_SOURCE_PREFIX = parserConfig.sourcePrefix;
    rows = {
      'SELECT application_id, desnz_ref': [{ application_id: APPLICATION_ID, desnz_ref: 'CPO00017', type: 'CPO' }],
      'INSERT INTO address': [{ address_id: 'address-1' }],
      'INSERT INTO cpo_objection_submission': [{ submission_id: 'submission-1', submitted_at: new Date('2026-12-14T00:00:00.000Z') }],
      'INSERT INTO cpo_objection (': [{ objection_id: 'objection-5', objection_reference: 'OBJ-000005', objector_name: 'Ann Lee', status: 'SUBMITTED' }],
      'INSERT INTO application_outbox': [{ outbox_id: 'outbox-1' }],
      'SELECT o.objection_id, o.status': [{ objection_id: 'objection-2', status: 'SUBMITTED' }],
      'INSERT INTO cpo_objection_withdrawal\n': [{ withdrawal_id: 'withdrawal-1' }],
    };
    query.mockImplementation(async (sql: string) => {
      const key = Object.keys(rows).find((start) => sql.startsWith(start));
      return { rowCount: 1, rows: key ? rows[key] : [] };
    });
    (getPool as jest.Mock).mockResolvedValue({
      connect: jest.fn().mockResolvedValue({ query, release } as unknown as PoolClient),
    } as unknown as Pool);
  });

  it('parses objection events as CPO events and refuses them for another application type', () => {
    expect(parseSqsMessage(body('CPO_OBJECTION_RECORDED', objectionPayload), parserConfig)).toMatchObject({
      eventType: 'CPO_OBJECTION_RECORDED',
      applicationId: APPLICATION_ID,
      payload: { source: 'LETTER', objectorName: 'Ann Lee' },
    });
    expect(() => parseSqsMessage(body('CPO_OBJECTION_RECORDED', objectionPayload, { Application_Type__c: 'NWL' }), parserConfig))
      .toThrow(expect.objectContaining({ code: 'INVALID_APPLICATION_TYPE' }));
  });

  it('saves the objection, its audit row and the reference event for Salesforce in the inbox transaction', async () => {
    const response = await invoke(sqsEvent(body('CPO_OBJECTION_RECORDED', objectionPayload)), lambdaContext());

    expect(response).toEqual({ batchItemFailures: [] });
    const calls = sqlCalls();
    expect(calls[0]).toBe('BEGIN');
    expect(calls[calls.length - 1]).toBe('COMMIT');
    expect(callWith('INSERT INTO integration_inbox')![1]).toEqual(
      ['sf-event-9', 'external-crm', 'CPO_OBJECTION_RECORDED', '1', APPLICATION_ID, 'CPO', 'CORR-9', '500009'],
    );
    expect(callWith('INSERT INTO cpo_objection_submission')![1]).toEqual([
      APPLICATION_ID, 'myself', 'Ann Lee', null, 'address-1', 'I object to the access route.', '2026-12-14',
      'LETTER', 'a0X8d00000Abc12EAB', '005Ae00000LSGkEIAX',
    ]);
    expect(callWith('INSERT INTO cpo_objection (')![1]).toEqual(['submission-1', 'Ann Lee']);

    const audit = callWith('INSERT INTO audit_event')![1] as unknown[];
    expect(audit).toEqual(expect.arrayContaining(['data_access', 'data.created', 'cpo_objection', 'objection-5', 'CORR-9']));
    expect(JSON.stringify(audit)).not.toMatch(/Ann Lee|Mill Row|NT4 1AA|access route/);

    const [, outbox] = callWith('INSERT INTO application_outbox')!;
    expect(outbox[0]).toBe(APPLICATION_ID);
    expect(outbox[1]).toBe('CPO_OBJECTION_SUBMITTED');
    expect(outbox[3]).toBe('CPO_OBJECTION_SUBMITTED:submission-1');
    expect(JSON.parse(outbox[2])).toMatchObject({
      eventType: 'CPO_OBJECTION_SUBMITTED',
      correlationId: 'CORR-9',
      desnzRef: 'CPO00017',
      formType: 'CPO',
      submission: { submissionId: 'submission-1', source: 'LETTER', salesforceRecordId: 'a0X8d00000Abc12EAB', documents: [] },
      objections: [{ objectionId: 'objection-5', objectionReference: 'OBJ-000005', objectorName: 'Ann Lee', status: 'LIVE' }],
    });
    expect(calls.some((sql) => sql.startsWith("UPDATE integration_inbox SET status = 'PROCESSED'"))).toBe(true);
  });

  it('writes nothing more for a Salesforce objection that is already saved', async () => {
    rows['SELECT submission_id, application_id'] = [{ submission_id: 'submission-1', application_id: APPLICATION_ID }];

    const response = await invoke(sqsEvent(body('CPO_OBJECTION_RECORDED', objectionPayload)), lambdaContext());

    expect(response).toEqual({ batchItemFailures: [] });
    expect(callWith('INSERT INTO cpo_objection_submission')).toBeUndefined();
    expect(callWith('INSERT INTO application_outbox')).toBeUndefined();
    expect(sqlCalls()).toContain('COMMIT');
  });

  it('rolls back and returns the message when the application is not a CPO', async () => {
    rows['SELECT application_id, desnz_ref'] = [];

    const response = await invoke(sqsEvent(body('CPO_OBJECTION_RECORDED', objectionPayload)), lambdaContext());

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'msg-9' }] });
    expect(sqlCalls()).toContain('ROLLBACK');
    expect(callWith('INSERT INTO cpo_objection_submission')).toBeUndefined();
  });

  it('withdraws the objection with its source, date and reason, and sends nothing back to Salesforce', async () => {
    const response = await invoke(sqsEvent(body('CPO_OBJECTION_WITHDRAWAL_RECORDED', withdrawalPayload)), lambdaContext());

    expect(response).toEqual({ batchItemFailures: [] });
    expect(callWith('SELECT o.objection_id, o.status')![1]).toEqual([APPLICATION_ID, 'OBJ-000002']);
    expect(callWith('INSERT INTO cpo_objection_withdrawal\n')![1]).toEqual([
      APPLICATION_ID, 'Agreed terms with the applicant.', '2026-12-15', 'EMAIL', 'a0Y8d00000Xyz34EAB', '005Ae00000LSGkEIAX',
    ]);
    expect(callWith('INSERT INTO cpo_objection_withdrawal_item')![1]).toEqual(['withdrawal-1', 'objection-2']);
    expect(callWith('UPDATE cpo_objection\n')![1]).toEqual(['objection-2']);
    const audit = callWith('INSERT INTO audit_event')![1] as unknown[];
    expect(audit).toEqual(expect.arrayContaining(['data.updated', 'cpo_objection', 'objection-2']));
    expect(JSON.stringify(audit)).not.toContain('Agreed terms');
    expect(callWith('INSERT INTO application_outbox')).toBeUndefined();
    expect(sqlCalls()).toContain('COMMIT');
  });

  it('writes nothing more for a Salesforce withdrawal that is already saved', async () => {
    rows['SELECT withdrawal_id'] = [{ withdrawal_id: 'withdrawal-1' }];

    await invoke(sqsEvent(body('CPO_OBJECTION_WITHDRAWAL_RECORDED', withdrawalPayload)), lambdaContext());

    expect(callWith('SELECT o.objection_id, o.status')).toBeUndefined();
    expect(callWith('INSERT INTO cpo_objection_withdrawal\n')).toBeUndefined();
  });

  it.each([
    ['not on this application', []],
    ['already withdrawn', [{ objection_id: 'objection-2', status: 'WITHDRAWN' }]],
  ])('rolls back a withdrawal of an objection %s', async (_case, found) => {
    rows['SELECT o.objection_id, o.status'] = found;

    const response = await invoke(sqsEvent(body('CPO_OBJECTION_WITHDRAWAL_RECORDED', withdrawalPayload)), lambdaContext());

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'msg-9' }] });
    expect(sqlCalls()).toContain('ROLLBACK');
    expect(callWith('INSERT INTO cpo_objection_withdrawal\n')).toBeUndefined();
  });
});
