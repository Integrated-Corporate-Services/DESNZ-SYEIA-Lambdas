import type { PoolClient } from 'pg';
import type { AdditionalPaymentRequestPayload } from '../types';
import { INSERT_ADDITIONAL_PAYMENT_REQUEST } from './queries/additional-payment-request.queries';

// Returns null when this Salesforce request was already stored (salesforce_request_id is unique).
export async function createAdditionalPaymentRequest(
  client: PoolClient,
  applicationId: string,
  payload: AdditionalPaymentRequestPayload,
): Promise<string | null> {
  const amountPence = Math.round(payload.amountPayable * 100);
  const items = [{ description: payload.invoiceDescription, amountPence }];

  const { rows } = await client.query<{ request_id: string }>(INSERT_ADDITIONAL_PAYMENT_REQUEST, [
    applicationId,
    payload.paymentRequestId,
    payload.invoiceDescription,
    payload.requestedDate,
    payload.currency,
    amountPence,
    JSON.stringify(items),
    JSON.stringify(payload),
  ]);
  return rows[0]?.request_id ?? null;
}
