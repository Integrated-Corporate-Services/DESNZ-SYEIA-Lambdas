export interface CaseworkEventRow {
  id: string;
  event_type: string;
  payload_json: Record<string, unknown>;
  processing_status: string;
  failure_reason: string | null;
  correlation_id: string | null;
}

export const SUPPORTED_EVENT_TYPES = [
  'FURTHER_INFORMATION_REQUEST',
  'CPO_OBJECTION_RECORDED',
  'CPO_OBJECTION_WITHDRAWAL_RECORDED',
] as const;

export type SupportedEventType = (typeof SUPPORTED_EVENT_TYPES)[number];

export interface FurtherInformationRequestPayload {
  salesforceFirId: string;
  salesforceRequestId: string | null;
  recipientType: string;
  responseDueDate: string;
  message: string;
}

export interface ParsedEventBase {
  sourceEventId: string;
  schemaVersion: string;
  applicationId: string;
  applicationType: string;
  correlationId: string | null;
  caseId: string | null;
  createdById: string | null;
  createdDate: Date | null;
}

export interface ParsedFurtherInformationRequestEvent extends ParsedEventBase {
  eventType: 'FURTHER_INFORMATION_REQUEST';
  payload: FurtherInformationRequestPayload;
}

export type CpoObjectionSource = 'EMAIL' | 'LETTER';

export interface CpoObjectionAddress {
  line1: string;
  line2: string | null;
  townCity: string;
  county: string | null;
  postcode: string;
}

export interface CpoObjectionRecordedPayload {
  salesforceObjectionId: string;
  source: CpoObjectionSource;
  /** The date the letter or email was received, YYYY-MM-DD. */
  dateSubmitted: string;
  objectorType: string;
  contact: {
    name: string;
    email: string | null;
    organisationName: string | null;
    address: CpoObjectionAddress;
  };
  /** The person or organisation making the objection; an organisation objects in its own name. */
  objectorName: string;
  objectionSummary: string;
}

export interface CpoObjectionWithdrawalRecordedPayload {
  salesforceWithdrawalId: string;
  objectionReference: string;
  source: CpoObjectionSource;
  dateSubmitted: string;
  reason: string | null;
}

export interface ParsedCpoObjectionRecordedEvent extends ParsedEventBase {
  eventType: 'CPO_OBJECTION_RECORDED';
  payload: CpoObjectionRecordedPayload;
}

export interface ParsedCpoObjectionWithdrawalRecordedEvent extends ParsedEventBase {
  eventType: 'CPO_OBJECTION_WITHDRAWAL_RECORDED';
  payload: CpoObjectionWithdrawalRecordedPayload;
}

export type ParsedEvent =
  | ParsedFurtherInformationRequestEvent
  | ParsedCpoObjectionRecordedEvent
  | ParsedCpoObjectionWithdrawalRecordedEvent;

export interface FatalSqsMessage {
  eventId: string;
  reason: string;
  originalPayload: unknown;
}

export interface WorkerResult {
  eventId: string;
  outcome: 'PROCESSED' | 'SKIPPED_TERMINAL' | 'FATAL' | 'RETRY';
}

export interface CaseworkEventRepository {
  findById(id: string): Promise<CaseworkEventRow | null>;
  markProcessing(id: string): Promise<void>;
  markProcessed(id: string): Promise<void>;
  markRetryableFailure(id: string, reason: string): Promise<void>;
  markFatal(id: string, reason: string): Promise<void>;
}
