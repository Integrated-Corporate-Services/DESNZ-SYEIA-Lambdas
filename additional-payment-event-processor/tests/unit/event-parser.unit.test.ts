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
