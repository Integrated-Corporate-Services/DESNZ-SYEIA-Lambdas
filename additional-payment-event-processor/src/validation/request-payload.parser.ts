import { ADDITIONAL_PAYMENT_REQUESTED_STATUS } from '../constants';
import type { AdditionalPaymentRequestPayload } from '../types';
import { asString, fail, isEmail, isIsoDate } from './field-parsers';

const PAYLOAD_ERROR = 'INVALID_ADDITIONAL_PAYMENT_PAYLOAD';

function parseAmountPayable(value: unknown): number {
  const isPositive = typeof value === 'number' && Number.isFinite(value) && value > 0;
  const pence = isPositive ? Math.round(value * 100) : 0;
  if (!isPositive || pence <= 0 || Math.abs(value * 100 - pence) > 1e-6) {
    return fail('amountPayable must be a positive amount in pounds with at most 2 decimal places', PAYLOAD_ERROR);
  }
  return value;
}

function parseRequestedDate(value: unknown): string {
  const date = asString(value, PAYLOAD_ERROR, 'requestedDate is required');
  if (!isIsoDate(date)) {
    return fail('requestedDate must be a valid YYYY-MM-DD date', PAYLOAD_ERROR);
  }
  return date;
}

export function parseRequestPayload(payload: Record<string, unknown>): AdditionalPaymentRequestPayload {
  const email = asString(payload.applicantContactEmail, PAYLOAD_ERROR, 'applicantContactEmail is required');
  if (!isEmail(email)) {
    return fail('applicantContactEmail must be a valid email address', PAYLOAD_ERROR);
  }

  const currency = asString(payload.currency, PAYLOAD_ERROR, 'currency is required');
  if (currency !== 'GBP') {
    return fail(`Unsupported currency: ${currency}`, PAYLOAD_ERROR);
  }

  const paymentStatus = asString(payload.paymentStatus, PAYLOAD_ERROR, 'paymentStatus is required');
  if (paymentStatus !== ADDITIONAL_PAYMENT_REQUESTED_STATUS) {
    return fail(`Unsupported paymentStatus: ${paymentStatus}`, PAYLOAD_ERROR);
  }

  return {
    paymentRequestId: asString(payload.paymentRequestId, PAYLOAD_ERROR, 'paymentRequestId is required'),
    recipientType: asString(payload.recipientType, PAYLOAD_ERROR, 'recipientType is required'),
    applicantContactEmail: email,
    amountPayable: parseAmountPayable(payload.amountPayable),
    currency,
    requestedDate: parseRequestedDate(payload.requestedDate),
    invoiceDescription: asString(payload.invoiceDescription, PAYLOAD_ERROR, 'invoiceDescription is required'),
    paymentStatus,
  };
}
