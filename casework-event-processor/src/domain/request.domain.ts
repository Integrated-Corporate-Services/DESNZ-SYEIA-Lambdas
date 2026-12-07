export interface RequestAuditContext {
  sourceEventId: string;
  correlationId: string | null;
  caseId: string | null;
  applicationType: string;
}

export interface CreateRequestCommand {
  question: string;
  recipientType: string;
  deadlineAt?: string;
  salesforceFirId: string;
  salesforceRequestId?: string | null;
  createdAt?: Date;
  audit?: RequestAuditContext;
}