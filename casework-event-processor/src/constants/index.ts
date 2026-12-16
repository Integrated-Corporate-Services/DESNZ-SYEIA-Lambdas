export const TERMINAL_STATUSES = ['PROCESSED', 'FATAL'] as const;

export const PROCESSING_STATUS = {
  RECEIVED: 'RECEIVED',
  ENQUEUING: 'ENQUEUING',
  ENQUEUED: 'ENQUEUED',
  PROCESSING: 'PROCESSING',
  PROCESSED: 'PROCESSED',
  FAILED_RETRYABLE: 'FAILED_RETRYABLE',
  FATAL: 'FATAL',
} as const;

export const LOG_MESSAGES = {
  HANDLER_INVOCATION_START: 'Lambda handler invoked',
  HANDLER_INVOCATION_COMPLETE: 'Lambda handler completed successfully',
  HANDLER_INVOCATION_FAILED: 'Lambda handler failed',
  EVENT_PROCESSED: 'Event processed successfully',
  EVENT_SKIPPED_TERMINAL: 'Event already in terminal state',
  EVENT_FATAL: 'Event marked as fatal',
  EVENT_RETRYABLE_FAILURE: 'Retryable failure occurred',
} as const;

// SYEIA-2614: objections and withdrawals a case officer records in Salesforce (SYEIA-2968, SYEIA-2971).
export const CPO_OBJECTION_EVENT_TYPE = {
  RECORDED: 'CPO_OBJECTION_RECORDED',
  WITHDRAWAL_RECORDED: 'CPO_OBJECTION_WITHDRAWAL_RECORDED',
} as const;

// Same limits as the public objection journey in the backend (CPO_OBJECTION_LIMITS).
export const CPO_OBJECTION_LIMITS = {
  NAME_MAX_LENGTH: 200,
  EMAIL_MAX_LENGTH: 200,
  OBJECTION_SUMMARY_MAX_LENGTH: 4000,
  WITHDRAWAL_REASON_MAX_LENGTH: 200,
  SALESFORCE_ID_MAX_LENGTH: 255,
} as const;

export const CPO_OBJECTION_SOURCES = ['EMAIL', 'LETTER'] as const;
export const CPO_OBJECTOR_TYPES = ['myself', 'organisation', 'representative'] as const;
