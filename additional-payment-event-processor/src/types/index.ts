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
] as const;

export type SupportedEventType = (typeof SUPPORTED_EVENT_TYPES)[number];

export interface AdditionalPaymentRequestPayload {
  paymentRequestId: string;
  recipientType: string;
  applicantContactEmail: string;
  // Pounds as sent by Salesforce; converted to pence on write.
  amountPayable: number;
  currency: string;
  requestedDate: string;
  invoiceDescription: string;
  paymentStatus: string;
}

export interface ParsedAdditionalPaymentRequestEvent {
  sourceEventId: string;
  eventType: 'ADDITIONAL_PAYMENT_REQUEST';
  schemaVersion: string;
  applicationId: string;
  applicationType: string;
  correlationId: string | null;
  caseId: string | null;
  createdById: string | null;
  createdDate: Date | null;
  payload: AdditionalPaymentRequestPayload;
}

export type ParsedEvent = ParsedAdditionalPaymentRequestEvent;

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
