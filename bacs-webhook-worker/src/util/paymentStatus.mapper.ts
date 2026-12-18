export const SUPPORTED_BACS_EVENT_TYPE = 'PAYMENT_STATUS_UPDATE';

export const WEBHOOK_STATUS = {
  PROCESSED: 'PROCESSED',
  FAILED: 'FAILED',
} as const;

export const WORKER_UPDATED_BY = 'bacs-webhook-worker';

export const PAYMENT_TABLE_PROVIDER = {
  BACS: 'bacs',
} as const;

const RECOGNISED_UKSBS_STATUSES = new Set(['PAID', 'SUCCESS', 'COMPLETED', 'FAILED']);

export function mapUksbsStatusToPaymentStatus(uksbsStatus: string): string | null {
  return RECOGNISED_UKSBS_STATUSES.has(uksbsStatus.toUpperCase()) ? uksbsStatus : null;
}
