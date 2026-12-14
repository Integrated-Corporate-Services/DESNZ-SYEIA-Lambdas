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
  paymentStatus: 'PROCESSING_ADDITIONAL_PAYMENT',
};

function bodyWith(payload: Record<string, unknown> = {}) {
  return JSON.stringify({
    source: 'aws.partner/salesforce.com/example',
    'detail-type': parserConfig.detailType,
    id: '8f3a2c7d-5a1e-4b96-9d7b-2c4f8e1a7d63',
    detail: {
      payload: {
        Event_Type__c: 'ADDITIONAL_PAYMENT_REQUEST',
        Schema_Version__c: '1',
        Application_Id__c: '550e8400-e29b-41d4-a716-446655440000',
        Application_Type__c: 'S37',
        Correlation_Id__c: 'CORR-123',
        Case_Id__c: '500001',
        CreatedById: '005001',
        CreatedDate: '2026-09-08T10:00:00.000Z',
        Payload__c: JSON.stringify({ ...validPayload, ...payload }),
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
    parsed.detail.payload.Event_Type__c = 'ADDITIONAL_PAYMENT_RECEIVED';

    expect(() => parseSqsMessage(JSON.stringify(parsed), parserConfig)).toThrow('Unsupported event type');
  });
});


const config = { detailType: 'Additional_Payment_Event__e', sourcePrefix: 'aws.partner/salesforce.com/' };
const APPLICATION_ID = '8d271e1c-a72e-40e6-8f2c-2b5dda633583';
const PAYMENT_REQUEST_ID = 'c71d9f4b-8e52-4a3f-b6d1-91e7c2a5f84e';

function body(detailPayload: Record<string, unknown>, payload: Record<string, unknown>): string {
  return JSON.stringify({
    id: '3b9e6f12-7c4d-4a85-b0e2-6d1f9a4c2e57',
    'detail-type': 'Additional_Payment_Event__e',
    source: 'aws.partner/salesforce.com/123/abc',
    detail: {
      id: 'detail-id',
      payload: {
        Application_Id__c: APPLICATION_ID,
        Application_Type__c: 'S37',
        Case_Id__c: '500001',
        Payload__c: JSON.stringify(payload),
        ...detailPayload,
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
  it('parses a withdrawal declared with Event_Type__c', () => {
    const event = parseSqsMessage(body({ Event_Type__c: 'ADDITIONAL_PAYMENT_WITHDRAWN' }, withdrawnPayload), config);
    expect(event).toMatchObject({
      eventType: 'ADDITIONAL_PAYMENT_WITHDRAWN',
      sourceEventId: '3b9e6f12-7c4d-4a85-b0e2-6d1f9a4c2e57',
      applicationId: APPLICATION_ID,
      applicationType: 'S37',
      caseId: '500001',
      payload: withdrawnPayload,
    });
  });

  it('treats a REQUEST_WITHDRAWN paymentStatus as a withdrawal even when Event_Type__c says ADDITIONAL_PAYMENT_REQUEST', () => {
    const event = parseSqsMessage(body({ Event_Type__c: 'ADDITIONAL_PAYMENT_REQUEST' }, withdrawnPayload), config);
    expect(event.eventType).toBe('ADDITIONAL_PAYMENT_WITHDRAWN');
  });

  it('rejects a blank Event_Type__c', () => {
    expect(errorCode(() => parseSqsMessage(body({ Event_Type__c: '  ' }, withdrawnPayload), config))).toBe('MISSING_EVENT_TYPE');
  });

  it('recognises a withdrawal from paymentStatus when Event_Type__c is absent', () => {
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
    const code = errorCode(() => parseSqsMessage(body({ Event_Type__c: 'ADDITIONAL_PAYMENT_WITHDRAWN' }, payload), config));
    expect(code).toBe('INVALID_ADDITIONAL_PAYMENT_WITHDRAWAL_PAYLOAD');
  });

  it('rejects an unsupported Event_Type__c', () => {
    expect(errorCode(() => parseSqsMessage(body({ Event_Type__c: 'SOMETHING_ELSE' }, withdrawnPayload), config))).toBe(
      'UNSUPPORTED_EVENT_TYPE',
    );
  });

  it('treats an event without Event_Type__c or a withdrawn paymentStatus as an additional payment request', () => {
    const requestPayload = {
      paymentRequestId: PAYMENT_REQUEST_ID,
      recipientType: 'APPLICANT',
      applicantContactEmail: 'alex.smith@applicant.co.uk',
      amountPayable: 1250,
      currency: 'GBP',
      requestedDate: '2026-09-08',
      invoiceDescription: 'Hearing costs',
      paymentStatus: 'PROCESSING_ADDITIONAL_PAYMENT',
    };
    const event = parseSqsMessage(body({}, requestPayload), config);
    expect(event).toMatchObject({ eventType: 'ADDITIONAL_PAYMENT_REQUEST', payload: requestPayload });
  });
});
