import { EventError } from '../errors';
import type { ParserConfig } from '../config/parser-config';
import { CPO_OBJECTION_EVENT_TYPE } from '../constants';
import { SUPPORTED_EVENT_TYPES } from '../types';
import type { FurtherInformationRequestPayload, ParsedEvent, SupportedEventType } from '../types';
import {
  parseCpoObjectionRecordedPayload,
  parseCpoObjectionWithdrawalRecordedPayload,
} from './cpo-objection-payload.parser';

const FIR_EVENT_DETAIL_TYPE = 'Further_Information_Request_Event__e';
const CPO_APPLICATION_TYPE = 'CPO';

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

// Salesforce labels the objector recipient LANDOWNER; both map to the internal OBJECTOR type.
const RECIPIENT_TYPE_ALIASES: Record<string, string> = { APPLICANT: 'APPLICANT', OBJECTOR: 'OBJECTOR', LANDOWNER: 'OBJECTOR' };

// Salesforce FIR events send recipient_Type__c on detail.payload; S37 sends typeOfInformation and NWL recipientType inside Payload__c.
function parseRecipientType(payload: Record<string, unknown>, detailPayload: Record<string, unknown> = {}): string {
  const selected = payload.recipientType ?? payload.typeOfInformation ?? detailPayload.recipient_Type__c ?? detailPayload.Recipient_Type__c;
  if (selected === undefined || selected === null) return 'APPLICANT';
  if (typeof selected !== 'string' || selected.trim() === '') {
    return fail('recipientType must be a non-empty string', 'INVALID_FURTHER_INFORMATION_REQUEST_PAYLOAD');
  }
  const recipientType = RECIPIENT_TYPE_ALIASES[selected.trim().toUpperCase()];
  if (!recipientType) {
    return fail('recipientType must be APPLICANT, OBJECTOR or LANDOWNER', 'INVALID_FURTHER_INFORMATION_REQUEST_PAYLOAD');
  }
  return recipientType;
}

function parseResponseDueDate(value: unknown): string {
  const date = asString(value, 'INVALID_FURTHER_INFORMATION_REQUEST_PAYLOAD', 'responseDueDate is required');
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return fail('responseDueDate must be a valid YYYY-MM-DD date', 'INVALID_FURTHER_INFORMATION_REQUEST_PAYLOAD');
  }
  return date;
}

function parseMessage(value: unknown): string {
  const message = asString(value, 'INVALID_FURTHER_INFORMATION_REQUEST_PAYLOAD', 'message is required');
  if (message.length > 5000) {
    return fail('message must be 5000 characters or fewer', 'INVALID_FURTHER_INFORMATION_REQUEST_PAYLOAD');
  }
  return message;
}

function parseFurtherInformationRequestPayload(
  payload: Record<string, unknown>,
  detailPayload: Record<string, unknown>,
): FurtherInformationRequestPayload {
  return {
    recipientType: parseRecipientType(payload, detailPayload),
    salesforceFirId: asString(payload.firId, 'INVALID_FURTHER_INFORMATION_REQUEST_PAYLOAD', 'firId is required'),
    salesforceRequestId: asOptionalString(payload.requestId),
    // Salesforce sends the deadline as FIR_Requested_Deadline.
    responseDueDate: parseResponseDueDate(payload.responseDueDate ?? payload.FIR_Requested_Deadline),
    message: parseMessage(payload.message),
  };
}

const isSupportedEventType = (value: string): value is SupportedEventType =>
  (SUPPORTED_EVENT_TYPES as readonly string[]).includes(value);

export function parseSqsMessage(body: string, config: ParserConfig): ParsedEvent {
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
  // Further_Information_Request_Event__e carries no Event_Type__c or Schema_Version__c; its detail-type says what it is.
  const isFirEvent = detailType === FIR_EVENT_DETAIL_TYPE;
  const eventType = asString(
    detailPayload.Event_Type__c ?? (isFirEvent ? 'FURTHER_INFORMATION_REQUEST' : undefined),
    'MISSING_EVENT_TYPE',
    'Event_Type__c is required',
  );
  if (!isSupportedEventType(eventType)) {
    return fail(`Unsupported event type: ${eventType}`, 'UNSUPPORTED_EVENT_TYPE');
  }

  const schemaVersion = asString(
    detailPayload.Schema_Version__c ?? (isFirEvent ? '1' : undefined),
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

  const base = {
    sourceEventId,
    schemaVersion,
    applicationId,
    applicationType,
    correlationId: asOptionalString(detailPayload.Correlation_Id__c) ?? asOptionalString(detail.id),
    caseId: asOptionalString(detailPayload.Case_Id__c ?? detailPayload.Case__c),
    createdById: asOptionalString(detailPayload.CreatedById),
    createdDate: parseCreatedDate(detailPayload.CreatedDate),
  };

  if (eventType === CPO_OBJECTION_EVENT_TYPE.RECORDED || eventType === CPO_OBJECTION_EVENT_TYPE.WITHDRAWAL_RECORDED) {
    // Objections are only taken against a compulsory purchase order (SYEIA-2614).
    if (applicationType.trim().toUpperCase() !== CPO_APPLICATION_TYPE) {
      return fail('Objection events must be for a CPO application', 'INVALID_APPLICATION_TYPE');
    }
    return eventType === CPO_OBJECTION_EVENT_TYPE.RECORDED
      ? { ...base, eventType, payload: parseCpoObjectionRecordedPayload(payload) }
      : { ...base, eventType, payload: parseCpoObjectionWithdrawalRecordedPayload(payload) };
  }

  return { ...base, eventType, payload: parseFurtherInformationRequestPayload(payload, detailPayload) };
}