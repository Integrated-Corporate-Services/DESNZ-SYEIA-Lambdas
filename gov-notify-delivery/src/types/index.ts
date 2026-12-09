export interface NotifyEmailMessage {
  schemaVersion: number;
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

export interface EmailNotificationRow {
  notification_id: string;
  client_reference: string;
  template_id: string;
  recipient_email: string;
  status: string | null;
  notify_id: string | null;
  personalisation: Record<string, unknown> | null;
  entity_id: string | null;
}

export interface ClaimResult {
  notificationId: string;
  previousStatus: string | null;
}

export interface ApplicationEligibility {
  status: string;
  hasSuccessfulPayment: boolean;
  hasBankTransferPayment: boolean;
}

export type DeliveryOutcome =
  | 'SENT'
  | 'ALREADY_SENT'
  | 'ALREADY_FINAL'
  | 'NOT_ELIGIBLE'
  | 'PERMANENT_FAILURE';

export interface FatalSqsMessage {
  reference: string | null;
  correlationId: string | null;
  reason: string;
  originalPayload: unknown;
}
