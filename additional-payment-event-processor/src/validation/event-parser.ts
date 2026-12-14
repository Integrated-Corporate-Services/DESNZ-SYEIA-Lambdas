import type { ParserConfig } from '../config/parser-config';
import { ADDITIONAL_PAYMENT_EVENT_TYPE } from '../constants/withdrawal.constants';
import { SUPPORTED_EVENT_TYPES, type ParsedEvent, type SupportedEventType } from '../types';
import { asOptionalString, asRecord, asString, fail, parseJsonRecord } from './field-parsers';
import { parseRequestPayload } from './request-payload.parser';
import { isWithdrawnPayload, parseWithdrawnPayload } from './withdrawn-payload.parser';

const ADDITIONAL_PAYMENT_EVENT_DETAIL_TYPE = 'Additional_Payment_Event__e';
const APPLICATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseCreatedDate(value: unknown): Date | null {
  const raw = asOptionalString(value);
  if (!raw) return null;

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return fail('CreatedDate must be a valid ISO date-time', 'INVALID_CREATED_DATE_VALUE');
  }
  return parsed;
}

function isSupportedEventType(value: string): value is SupportedEventType {
  return (SUPPORTED_EVENT_TYPES as readonly string[]).includes(value);
}

function declaredEventType(declared: unknown, isAdditionalPaymentEvent: boolean): SupportedEventType | null {
  if (declared === undefined || declared === null) {
    if (!isAdditionalPaymentEvent) {
      return fail('Event_Type__c is required', 'MISSING_EVENT_TYPE');
    }
    return null;
  }
  const eventType = asString(declared, 'MISSING_EVENT_TYPE', 'Event_Type__c is required');
  if (!isSupportedEventType(eventType)) {
    return fail(`Unsupported event type: ${eventType}`, 'UNSUPPORTED_EVENT_TYPE');
  }
  return eventType;
}

function resolveEventType(declared: SupportedEventType | null, payload: Record<string, unknown>): SupportedEventType {
  if (isWithdrawnPayload(payload)) {
    return ADDITIONAL_PAYMENT_EVENT_TYPE.WITHDRAWN;
  }
  return declared ?? ADDITIONAL_PAYMENT_EVENT_TYPE.REQUEST;
}

export function parseSqsMessage(body: string, config: ParserConfig): ParsedEvent {
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(body);
  } catch {
    return fail('SQS body is not valid JSON', 'INVALID_SQS_BODY');
  }

  const envelope = asRecord(parsedBody, 'INVALID_EVENTBRIDGE_ENVELOPE', 'EventBridge envelope must be an object');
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
  const isAdditionalPaymentEvent = detailType === ADDITIONAL_PAYMENT_EVENT_DETAIL_TYPE;
  const declared = declaredEventType(detailPayload.Event_Type__c, isAdditionalPaymentEvent);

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
  if (!APPLICATION_ID.test(applicationId)) {
    return fail('Application_Id__c must be a UUID', 'INVALID_APPLICATION_ID');
  }
  const applicationType = asString(
    detailPayload.Application_Type__c ?? detailPayload.Type_of_Application__c,
    'MISSING_APPLICATION_TYPE',
    'Application_Type__c or Type_of_Application__c is required',
  );
  const rawPayload = asString(detailPayload.Payload__c, 'MISSING_PAYLOAD', 'Payload__c is required');
  const payload = parseJsonRecord(rawPayload, 'INVALID_JSON_PAYLOAD', 'Payload__c must contain valid JSON');
  const eventType = resolveEventType(declared, payload);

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

  if (eventType === ADDITIONAL_PAYMENT_EVENT_TYPE.WITHDRAWN) {
    return { ...base, eventType, payload: parseWithdrawnPayload(payload) };
  }
  return { ...base, eventType, payload: parseRequestPayload(payload) };
}
