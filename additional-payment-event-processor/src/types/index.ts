export interface AdditionalPaymentEventRow {
  id: string;
  event_type: string;
  payload_json: Record<string, unknown>;
  processing_status: string;
  failure_reason: string | null;
  correlation_id: string | null;
}

export const SUPPORTED_EVENT_TYPES = [
  'ADDITIONAL_PAYMENT_REQUEST',
  'ADDITIONAL_PAYMENT_WITHDRAWN',
] as const;

export type SupportedEventType = (typeof SUPPORTED_EVENT_TYPES)[number];

export interface AdditionalPaymentRequestPayload {
  paymentRequestId: string;
  recipientType: string;
  applicantContactEmail: string;
  amountPayable: number;
  currency: string;
  requestedDate: string;
  invoiceDescription: string;
  paymentStatus: string;
}

export interface AdditionalPaymentWithdrawnPayload {
  paymentRequestId: string;
  paymentStatus: string;
  withdrawnDate: string | null;
  applicantContactEmail: string | null;
}

interface ParsedEventBase {
  sourceEventId: string;
  schemaVersion: string;
  applicationId: string;
  applicationType: string;
  correlationId: string | null;
  caseId: string | null;
  createdById: string | null;
  createdDate: Date | null;
}

export interface ParsedAdditionalPaymentRequestEvent extends ParsedEventBase {
  eventType: 'ADDITIONAL_PAYMENT_REQUEST';
  payload: AdditionalPaymentRequestPayload;
}

export interface ParsedAdditionalPaymentWithdrawnEvent extends ParsedEventBase {
  eventType: 'ADDITIONAL_PAYMENT_WITHDRAWN';
  payload: AdditionalPaymentWithdrawnPayload;
}

export type ParsedEvent = ParsedAdditionalPaymentRequestEvent | ParsedAdditionalPaymentWithdrawnEvent;

export interface NotifyEmailMessage {
  schemaVersion: 1;
  channel: 'EMAIL';
  templateId: string;
  templateName: string;
  emailAddress: string;
  personalisation: Record<string, unknown>;
  reference: string;
  purposeCode: string;
  entityType: string;
  entityId: string;
  userId?: string;
  correlationId: string;
  requestedAt: string;
}

export interface FatalSqsMessage {
  eventId: string;
  reason: string;
  originalPayload: unknown;
}

export interface WorkerResult {
  eventId: string;
  outcome: 'PROCESSED' | 'SKIPPED_TERMINAL' | 'FATAL' | 'RETRY';
}

export interface AdditionalPaymentEventRepository {
  findById(id: string): Promise<AdditionalPaymentEventRow | null>;
  markProcessing(id: string): Promise<void>;
  markProcessed(id: string): Promise<void>;
  markRetryableFailure(id: string, reason: string): Promise<void>;
  markFatal(id: string, reason: string): Promise<void>;
}
