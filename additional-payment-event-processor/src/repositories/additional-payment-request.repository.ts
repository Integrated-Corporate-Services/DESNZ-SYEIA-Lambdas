import type { PoolClient } from 'pg';
import type { AdditionalPaymentRequestPayload } from '../types';
import {
  FIND_REQUEST_FOR_UPDATE,
  FIND_REQUEST_ID,
  HAS_LIVE_CARD_ATTEMPT,
  INSERT_ADDITIONAL_PAYMENT_REQUEST,
  MARK_REQUEST_WITHDRAWN,
} from './queries/additional-payment-request.queries';

export interface LockedAdditionalPaymentRequest {
  requestId: string;
  applicationId: string;
  status: string;
}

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

export async function findRequestForUpdate(
  client: PoolClient,
  salesforceRequestId: string,
  applicationId: string,
): Promise<LockedAdditionalPaymentRequest | null> {
  const { rows } = await client.query<{ request_id: string; application_id: string; status: string }>(
    FIND_REQUEST_FOR_UPDATE,
    [salesforceRequestId, applicationId],
  );
  const row = rows[0];
  return row ? { requestId: row.request_id, applicationId: row.application_id, status: row.status } : null;
}

export async function findRequestId(
  client: PoolClient,
  salesforceRequestId: string,
  applicationId: string,
): Promise<string | null> {
  const { rows } = await client.query<{ request_id: string }>(FIND_REQUEST_ID, [salesforceRequestId, applicationId]);
  return rows[0]?.request_id ?? null;
}

export async function hasLiveCardAttempt(client: PoolClient, requestId: string): Promise<boolean> {
  const { rows } = await client.query<{ hasLiveCardAttempt: boolean }>(HAS_LIVE_CARD_ATTEMPT, [requestId]);
  return rows[0]?.hasLiveCardAttempt === true;
}

export async function markRequestWithdrawn(client: PoolClient, requestId: string): Promise<boolean> {
  const { rowCount } = await client.query(MARK_REQUEST_WITHDRAWN, [requestId]);
  return (rowCount ?? 0) > 0;
}
