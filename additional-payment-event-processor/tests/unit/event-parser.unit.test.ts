import { EventError } from '../../src/errors';
import { parseSqsMessage } from '../../src/validation/event-parser';

const parserConfig = {
  detailType: 'Additional_Payment_Event__e',
  sourcePrefix: 'aws.partner/salesforce.com/',
};

const validPayload = {
  paymentRequestId: 'c71d9f4b-8e52-4a3f-b6d1-91e7c2a5f84e',
  recipientType: 'APPLICANT',
  applicantContactEmail: 'alex.smith@applicant.co.uk',
  amountPayable: 1250.0,
  currency: 'GBP',
  requestedDate: '2026-09-08',
  invoiceDescription: 'PINS charged DESNZ for the hearing.',
  paymentStatus: 'ADDITIONAL_PAYMENT_REQUESTED',
};

function bodyWith(payload: Record<string, unknown> = {}) {
  return JSON.stringify({
    source: 'aws.partner/salesforce.com/example',
    'detail-type': parserConfig.detailType,
    id: '8f3a2c7d-5a1e-4b96-9d7b-2c4f8e1a7d63',
    detail: {
      id: 'detail-event-id',
      payload: {
        Payload__c: {
          eventType: 'ADDITIONAL_PAYMENT_REQUEST',
          schemaVersion: '1',
          applicationId: '550e8400-e29b-41d4-a716-446655440000',
          applicationType: 'S37',
          correlationId: 'CORR-123',
          caseId: '500001',
          createdById: '005001',
          createdDate: '2026-09-08T10:00:00.000Z',
          payload: { ...validPayload, ...payload },
        },
      },
    },
  });
}

describe('parseSqsMessage', () => {
  it('parses an additional payment request', () => {
    const event = parseSqsMessage(bodyWith(), parserConfig);

    expect(event.eventType).toBe('ADDITIONAL_PAYMENT_REQUEST');
    expect(event.applicationId).toBe('550e8400-e29b-41d4-a716-446655440000');
    expect(event.payload).toEqual(validPayload);
  });

  it('accepts a schema version other than 1', () => {
    const body = bodyWith();
    const parsed = JSON.parse(body);
    parsed.detail.payload.Payload__c.schemaVersion = '2';

    expect(parseSqsMessage(JSON.stringify(parsed), parserConfig).schemaVersion).toBe('2');
  });

  it.each([
    ['amountPayable', 0],
    ['amountPayable', 0.000000001],
    ['amountPayable', 12.345],
    ['currency', 'USD'],
    ['requestedDate', '08/09/2026'],
    ['requestedDate', '2026-02-30'],
    ['applicantContactEmail', 'not-an-email'],
    ['applicantContactEmail', `a@${'.'.repeat(50000)}!`],
    ['applicantContactEmail', 'alex@applicant..co.uk'],
    ['paymentStatus', 'PAID'],
    ['paymentRequestId', ''],
  ])('rejects an invalid %s (%p)', (field, value) => {
    expect(() => parseSqsMessage(bodyWith({ [field]: value }), parserConfig)).toThrow(EventError);
  });

  it('rejects an unsupported event type', () => {
    const body = bodyWith();
    const parsed = JSON.parse(body);
    parsed.detail.payload.Payload__c.eventType = 'ADDITIONAL_PAYMENT_RECEIVED';

    expect(() => parseSqsMessage(JSON.stringify(parsed), parserConfig)).toThrow('Unsupported event type');
  });
});


const config = { detailType: 'Additional_Payment_Event__e', sourcePrefix: 'aws.partner/salesforce.com/' };
const APPLICATION_ID = '8d271e1c-a72e-40e6-8f2c-2b5dda633583';
const PAYMENT_REQUEST_ID = 'c71d9f4b-8e52-4a3f-b6d1-91e7c2a5f84e';

function body(eventFields: Record<string, unknown>, payload: Record<string, unknown>): string {
  return JSON.stringify({
    id: '3b9e6f12-7c4d-4a85-b0e2-6d1f9a4c2e57',
    'detail-type': 'Additional_Payment_Event__e',
    source: 'aws.partner/salesforce.com/123/abc',
    detail: {
      id: 'detail-id',
      payload: {
        Payload__c: {
          eventType: 'ADDITIONAL_PAYMENT_REQUEST',
          schemaVersion: '1',
          applicationId: APPLICATION_ID,
          applicationType: 'S37',
          caseId: '500001',
          createdById: '005001',
          createdDate: '2026-09-08T10:00:00.000Z',
          payload,
          ...eventFields,
        },
      },
    },
  });
}

const withdrawnPayload = {
  paymentRequestId: PAYMENT_REQUEST_ID,
  paymentStatus: 'REQUEST_WITHDRAWN',
  withdrawnDate: '2026-09-15',
  applicantContactEmail: 'alex.smith@applicant.co.uk',
};

function errorCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof EventError ? error.code : 'NOT_AN_EVENT_ERROR';
  }
  return undefined;
}

describe('parseSqsMessage withdrawals', () => {
  it('parses a withdrawal declared with eventType', () => {
    const event = parseSqsMessage(body({ eventType: 'ADDITIONAL_PAYMENT_WITHDRAWN' }, withdrawnPayload), config);
    expect(event).toMatchObject({
      eventType: 'ADDITIONAL_PAYMENT_WITHDRAWN',
      sourceEventId: '3b9e6f12-7c4d-4a85-b0e2-6d1f9a4c2e57',
      applicationId: APPLICATION_ID,
      applicationType: 'S37',
      caseId: '500001',
      payload: withdrawnPayload,
    });
  });

  it('treats a REQUEST_WITHDRAWN paymentStatus as a withdrawal even when eventType says ADDITIONAL_PAYMENT_REQUEST', () => {
    const event = parseSqsMessage(body({ eventType: 'ADDITIONAL_PAYMENT_REQUEST' }, withdrawnPayload), config);
    expect(event.eventType).toBe('ADDITIONAL_PAYMENT_WITHDRAWN');
  });

  it('rejects a blank eventType', () => {
    expect(errorCode(() => parseSqsMessage(body({ eventType: '  ' }, withdrawnPayload), config))).toBe('MISSING_EVENT_TYPE');
  });

  it('recognises a withdrawal from paymentStatus when eventType is absent', () => {
    const event = parseSqsMessage(body({}, withdrawnPayload), config);
    expect(event.eventType).toBe('ADDITIONAL_PAYMENT_WITHDRAWN');
  });

  it('treats the optional withdrawal fields as absent when they are not sent', () => {
    const event = parseSqsMessage(
      body({}, { paymentRequestId: PAYMENT_REQUEST_ID, paymentStatus: 'REQUEST_WITHDRAWN' }),
      config,
    );
    expect(event.payload).toEqual({
      paymentRequestId: PAYMENT_REQUEST_ID,
      paymentStatus: 'REQUEST_WITHDRAWN',
      withdrawnDate: null,
      applicantContactEmail: null,
    });
  });

  it('keeps the date part of a withdrawnDate sent as a date-time', () => {
    const event = parseSqsMessage(body({}, { ...withdrawnPayload, withdrawnDate: '2026-09-15T14:30:00.000Z' }), config);
    expect(event.payload).toMatchObject({ withdrawnDate: '2026-09-15' });
  });

  it('ignores an invalid optional withdrawnDate or applicantContactEmail instead of rejecting the withdrawal', () => {
    const event = parseSqsMessage(
      body({}, { ...withdrawnPayload, withdrawnDate: '2026-02-30', applicantContactEmail: 'not-an-email' }),
      config,
    );
    expect(event.payload).toMatchObject({ paymentRequestId: PAYMENT_REQUEST_ID, withdrawnDate: null, applicantContactEmail: null });
  });

  it.each([
    ['paymentRequestId is missing', { paymentStatus: 'REQUEST_WITHDRAWN' }],
    ['paymentStatus is not REQUEST_WITHDRAWN', { ...withdrawnPayload, paymentStatus: 'PAID' }],
  ])('rejects a withdrawal when %s', (_case, payload) => {
    const code = errorCode(() => parseSqsMessage(body({ eventType: 'ADDITIONAL_PAYMENT_WITHDRAWN' }, payload), config));
    expect(code).toBe('INVALID_ADDITIONAL_PAYMENT_WITHDRAWAL_PAYLOAD');
  });

  it('rejects an unsupported eventType', () => {
    expect(errorCode(() => parseSqsMessage(body({ eventType: 'SOMETHING_ELSE' }, withdrawnPayload), config))).toBe(
      'UNSUPPORTED_EVENT_TYPE',
    );
  });

  it('treats an event without eventType or a withdrawn paymentStatus as an additional payment request', () => {
    const requestPayload = {
      paymentRequestId: PAYMENT_REQUEST_ID,
      recipientType: 'APPLICANT',
      applicantContactEmail: 'alex.smith@applicant.co.uk',
      amountPayable: 1250,
      currency: 'GBP',
      requestedDate: '2026-09-08',
      invoiceDescription: 'Hearing costs',
      paymentStatus: 'ADDITIONAL_PAYMENT_REQUESTED',
    };
    const event = parseSqsMessage(body({}, requestPayload), config);
    expect(event).toMatchObject({ eventType: 'ADDITIONAL_PAYMENT_REQUEST', payload: requestPayload });
  });
});

describe('parseSqsMessage with Payload__c as Salesforce sends it', () => {
  const config = { detailType: 'Additional_Payment_Event__e', sourcePrefix: 'aws.partner/salesforce.com/' };
  const nestedEnvelope = {
    sourceEventId: 'dcd7f543-f13d-4214-bea6-56562a899826',
    eventType: 'ADDITIONAL_PAYMENT_REQUEST',
    schemaVersion: '1',
    applicationId: '989fda5d-4b5b-4213-b70c-00cc6ba1a972',
    applicationType: 'S37',
    correlationId: '8fbf43aa-c3e4-4936-8016-9aafdb82388d',
    caseId: 'TEST-CASE-1',
    createdById: 'TEST-USER-1',
    createdDate: '2026-12-17T09:33:26.000Z',
    payload: {
      paymentRequestId: '8fbf43aa-c3e4-4936-8016-9aafdb82388d',
      recipientType: 'APPLICANT',
      applicantContactEmail: 'applicant@example.invalid',
      amountPayable: 150.0,
      currency: 'GBP',
      requestedDate: '2026-12-17',
      invoiceDescription: 'test',
      paymentStatus: 'ADDITIONAL_PAYMENT_REQUESTED',
    },
  };

  function salesforceBody(payloadField: unknown) {
    return JSON.stringify({
      version: '0',
      id: 'c8a37e00-cb45-b1dc-1095-0ddb85f7939b',
      'detail-type': 'Additional_Payment_Event__e',
      source: 'aws.partner/salesforce.com/test-org/test-channel',
      detail: {
        payload: {
          Payment_Request_Id__c: '8fbf43aa-c3e4-4936-8016-9aafdb82388d',
          Payload__c: payloadField,
          Event_Type__c: 'ADDITIONAL_PAYMENT_REQUEST',
          AWS_Application_Id__c: '989fda5d-4b5b-4213-b70c-00cc6ba1a972',
        },
        id: 'fcb7a698-019e-4bd0-b63e-227b61c464db',
      },
    });
  }

  function codeOf(action: () => unknown): string | undefined {
    try {
      action();
    } catch (error) {
      return (error as EventError).code;
    }
    return undefined;
  }

  it('parses Payload__c sent as a JSON string', () => {
    const event = parseSqsMessage(salesforceBody(JSON.stringify(nestedEnvelope)), config);

    expect(event).toMatchObject({
      eventType: 'ADDITIONAL_PAYMENT_REQUEST',
      applicationId: '989fda5d-4b5b-4213-b70c-00cc6ba1a972',
      applicationType: 'S37',
      correlationId: '8fbf43aa-c3e4-4936-8016-9aafdb82388d',
      payload: nestedEnvelope.payload,
    });
  });

  it.each([
    ['missing', undefined, 'MISSING_PAYLOAD'],
    ['empty', '', 'MISSING_PAYLOAD'],
    ['not valid JSON', '{not json', 'INVALID_JSON_PAYLOAD'],
    ['a JSON string of an array', '[]', 'INVALID_JSON_PAYLOAD'],
  ])('rejects Payload__c that is %s', (_case, payloadField, code) => {
    expect(codeOf(() => parseSqsMessage(salesforceBody(payloadField), config))).toBe(code);
  });
});
