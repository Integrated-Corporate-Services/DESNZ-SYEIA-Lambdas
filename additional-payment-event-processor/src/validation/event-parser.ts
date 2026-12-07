import { EventError } from '../errors';
import { PAYMENT_PENDING_SALESFORCE_STATUS } from '../constants';
import type { ParserConfig } from '../config/parser-config';
import type { AdditionalPaymentRequestPayload, ParsedAdditionalPaymentRequestEvent } from '../types';

const ADDITIONAL_PAYMENT_EVENT_DETAIL_TYPE = 'Additional_Payment_Event__e';
const ADDITIONAL_PAYMENT_REQUEST = 'ADDITIONAL_PAYMENT_REQUEST';
const PAYLOAD_ERROR = 'INVALID_ADDITIONAL_PAYMENT_PAYLOAD';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Dots are excluded from domain labels so each character matches only one way, avoiding polynomial backtracking
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

function fail(message: string, code: string): never {
  throw new EventError(message, code, false);
}

function asRecord(value: unknown, code: string, message: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(message, code);
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, code: string, message: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    return fail(message, code);
  }
  return value;
}

function asOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function parseJsonRecord(input: string, code: string, message: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    return fail(message, code);
  }
  return asRecord(value, code, message);
}

function parseCreatedDate(value: unknown): Date | null {
  const raw = asOptionalString(value);
  if (!raw) return null;

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return fail('CreatedDate must be a valid ISO date-time', 'INVALID_CREATED_DATE_VALUE');
  }
  return parsed;
}

function parseAmountPayable(value: unknown): number {
  const isPositive = typeof value === 'number' && Number.isFinite(value) && value > 0;
  const pence = isPositive ? Math.round(value * 100) : 0;
  // The rounded pence must be positive too, so tiny amounts such as 0.000000001 are not stored as zero
  if (!isPositive || pence <= 0 || Math.abs(value * 100 - pence) > 1e-6) {
    return fail('amountPayable must be a positive amount in pounds with at most 2 decimal places', PAYLOAD_ERROR);
  }
  return value;
}

function parseRequestedDate(value: unknown): string {
  const date = asString(value, PAYLOAD_ERROR, 'requestedDate is required');
  const parsed = new Date(date);
  // JavaScript rolls nonexistent dates (2026-02-30) forward, so the parsed date must round-trip to the input
  if (!ISO_DATE.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return fail('requestedDate must be a valid YYYY-MM-DD date', PAYLOAD_ERROR);
  }
  return date;
}

function parseAdditionalPaymentRequestPayload(payload: Record<string, unknown>): AdditionalPaymentRequestPayload {
  const email = asString(payload.applicantContactEmail, PAYLOAD_ERROR, 'applicantContactEmail is required');
  if (!EMAIL.test(email)) {
    return fail('applicantContactEmail must be a valid email address', PAYLOAD_ERROR);
  }

  const currency = asString(payload.currency, PAYLOAD_ERROR, 'currency is required');
  if (currency !== 'GBP') {
    return fail(`Unsupported currency: ${currency}`, PAYLOAD_ERROR);
  }

  const paymentStatus = asString(payload.paymentStatus, PAYLOAD_ERROR, 'paymentStatus is required');
  if (paymentStatus !== PAYMENT_PENDING_SALESFORCE_STATUS) {
    return fail(`Unsupported paymentStatus: ${paymentStatus}`, PAYLOAD_ERROR);
  }

  return {
    paymentRequestId: asString(payload.paymentRequestId, PAYLOAD_ERROR, 'paymentRequestId is required'),
    recipientType: asString(payload.recipientType, PAYLOAD_ERROR, 'recipientType is required'),
    applicantContactEmail: email,
    amountPayable: parseAmountPayable(payload.amountPayable),
    currency,
    requestedDate: parseRequestedDate(payload.requestedDate),
    invoiceDescription: asString(payload.invoiceDescription, PAYLOAD_ERROR, 'invoiceDescription is required'),
    paymentStatus,
  };
}

export function parseSqsMessage(body: string, config: ParserConfig): ParsedAdditionalPaymentRequestEvent {
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(body);
  } catch {
    return fail('SQS body is not valid JSON', 'INVALID_SQS_BODY');
  }

  const envelope = asRecord(
    parsedBody,
    'INVALID_EVENTBRIDGE_ENVELOPE',
    'EventBridge envelope must be an object',
  );
  const detailType = asString(envelope['detail-type'], 'INVALID_DETAIL_TYPE', 'detail-type is required');
  const allowedDetailTypes = config.detailType.split(',').map((value) => value.trim());
  if (!allowedDetailTypes.includes(detailType)) {
    return fail(`Unsupported detail-type: ${detailType}`, 'UNSUPPORTED_DETAIL_TYPE');
  }

  const source = asString(envelope.source, 'INVALID_SOURCE', 'source is required');
  if (!source.startsWith(config.sourcePrefix)) {
    return fail(`Unsupported source: ${source}`, 'UNSUPPORTED_SOURCE');
  }

  const detail = asRecord(envelope.detail, 'INVALID_EVENT_DETAIL', 'detail is required');
  const sourceEventId = asString(envelope.id, 'MISSING_SOURCE_EVENT_ID', 'id is required');
  const detailPayload = asRecord(detail.payload, 'INVALID_DETAIL_PAYLOAD', 'detail.payload is required');
  // Additional_Payment_Event__e carries no Event_Type__c or Schema_Version__c; its detail-type says what it is.
  const isAdditionalPaymentEvent = detailType === ADDITIONAL_PAYMENT_EVENT_DETAIL_TYPE;
  const eventType = asString(
    detailPayload.Event_Type__c ?? (isAdditionalPaymentEvent ? ADDITIONAL_PAYMENT_REQUEST : undefined),
    'MISSING_EVENT_TYPE',
    'Event_Type__c is required',
  );
  if (eventType !== ADDITIONAL_PAYMENT_REQUEST) {
    return fail(`Unsupported event type: ${eventType}`, 'UNSUPPORTED_EVENT_TYPE');
  }

  const schemaVersion = asString(
    detailPayload.Schema_Version__c ?? (isAdditionalPaymentEvent ? '1' : undefined),
    'MISSING_SCHEMA_VERSION',
    'Schema_Version__c is required',
  );
  if (schemaVersion !== '1') {
    return fail(`Unsupported schema version: ${schemaVersion}`, 'UNSUPPORTED_SCHEMA_VERSION');
  }

  const applicationId = asString(
    detailPayload.Application_Id__c ?? detailPayload.AWS_Application_Id__c,
    'MISSING_APPLICATION_ID',
    'Application_Id__c or AWS_Application_Id__c is required',
  );
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)) {
    return fail('Application_Id__c must be a UUID', 'INVALID_APPLICATION_ID');
  }
  const applicationType = asString(
    detailPayload.Application_Type__c ?? detailPayload.Type_of_Application__c,
    'MISSING_APPLICATION_TYPE',
    'Application_Type__c or Type_of_Application__c is required',
  );
  const rawPayload = asString(detailPayload.Payload__c, 'MISSING_PAYLOAD', 'Payload__c is required');
  const payload = parseJsonRecord(rawPayload, 'INVALID_JSON_PAYLOAD', 'Payload__c must contain valid JSON');

  return {
    sourceEventId,
    eventType,
    schemaVersion,
    applicationId,
    applicationType,
    correlationId: asOptionalString(detailPayload.Correlation_Id__c) ?? asOptionalString(detail.id),
    caseId: asOptionalString(detailPayload.Case_Id__c ?? detailPayload.Case__c),
    createdById: asOptionalString(detailPayload.CreatedById),
    createdDate: parseCreatedDate(detailPayload.CreatedDate),
    payload: parseAdditionalPaymentRequestPayload(payload),
  };
}
