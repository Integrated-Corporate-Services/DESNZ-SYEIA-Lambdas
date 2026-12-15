import { WITHDRAWN_PAYMENT_STATUS } from '../constants/withdrawal.constants';
import type { AdditionalPaymentWithdrawnPayload } from '../types';
import { asString, fail, toOptionalEmail, toOptionalIsoDate } from './field-parsers';

const PAYLOAD_ERROR = 'INVALID_ADDITIONAL_PAYMENT_WITHDRAWAL_PAYLOAD';

export function isWithdrawnPayload(payload: Record<string, unknown>): boolean {
  return payload.paymentStatus === WITHDRAWN_PAYMENT_STATUS;
}

export function parseWithdrawnPayload(payload: Record<string, unknown>): AdditionalPaymentWithdrawnPayload {
  const paymentStatus = asString(payload.paymentStatus, PAYLOAD_ERROR, 'paymentStatus is required');
  if (paymentStatus !== WITHDRAWN_PAYMENT_STATUS) {
    return fail(`paymentStatus must be ${WITHDRAWN_PAYMENT_STATUS} for a withdrawal`, PAYLOAD_ERROR);
  }
  return {
    paymentRequestId: asString(payload.paymentRequestId, PAYLOAD_ERROR, 'paymentRequestId is required').trim(),
    paymentStatus,
    withdrawnDate: toOptionalIsoDate(payload.withdrawnDate),
    applicantContactEmail: toOptionalEmail(payload.applicantContactEmail),
  };
}
