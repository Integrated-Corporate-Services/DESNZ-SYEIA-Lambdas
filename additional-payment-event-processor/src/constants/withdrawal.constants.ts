export const ADDITIONAL_PAYMENT_EVENT_TYPE = {
  REQUEST: 'ADDITIONAL_PAYMENT_REQUEST',
  WITHDRAWN: 'ADDITIONAL_PAYMENT_WITHDRAWN',
} as const;

export const WITHDRAWN_PAYMENT_STATUS = 'REQUEST_WITHDRAWN';

export const REQUEST_STATUS = {
  NOT_PAID: 'NOT_PAID',
  WITHDRAWN: 'WITHDRAWN',
} as const;

export const WITHDRAWAL_NOTIFICATION = {
  TYPE: 'ADDITIONAL_PAYMENT_WITHDRAWN',
  title: (desnzRef: string) => `Additional payment request withdrawn: ${desnzRef}`,
  MESSAGE: 'An additional payment request for your application has been withdrawn. View your Application Summary for details.',
} as const;

export const WITHDRAWAL_EMAIL = {
  TEMPLATE_NAME: 'additional_payment_request_withdrawn',
  PURPOSE_CODE: 'PAYMENT',
  ENTITY_TYPE: 'application',
  CHANNEL: 'email',
  PENDING_STATUS: 'pending',
  DEFAULT_APPLICANT_NAME: 'Applicant',
  reference: (requestId: string) => `additional-payment-withdrawn:${requestId}`,
} as const;

export const APPLICATION_TEAMS: Record<string, { name: string; email: string; summaryBasePath: string }> = {
  S37: { name: 'Section 37 Team', email: 's37consents@energysecurity.gov.uk', summaryBasePath: '/s-37' },
  NWL: { name: 'Necessary Wayleaves Team', email: 'necessarywayleaves@energysecurity.gov.uk', summaryBasePath: '/nwl' },
};

export const APPLICATION_SUMMARY_PATH = 'application-summary';
