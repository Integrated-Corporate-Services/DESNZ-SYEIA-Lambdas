export const INSERT_ADDITIONAL_PAYMENT_REQUEST = `INSERT INTO additional_payment_request
(application_id, salesforce_request_id, description, requested_at, currency, amount_pence, items, inbound_payload)
VALUES ($1, $2, $3, $4::date, $5, $6, $7::jsonb, $8::jsonb)
ON CONFLICT (salesforce_request_id) DO NOTHING
RETURNING request_id`;

export const FIND_REQUEST_FOR_UPDATE = `SELECT request_id, application_id, status
FROM additional_payment_request
WHERE salesforce_request_id = $1 AND application_id = $2
FOR UPDATE`;

export const FIND_REQUEST_ID = `SELECT request_id
FROM additional_payment_request
WHERE salesforce_request_id = $1 AND application_id = $2`;

export const HAS_LIVE_CARD_ATTEMPT = `SELECT EXISTS (
  SELECT 1 FROM additional_payment_attempt
  WHERE request_id = $1 AND method = 'CARD' AND status IN ('INITIATING', 'ACTIVE', 'UNKNOWN')
) AS "hasLiveCardAttempt"`;

export const MARK_REQUEST_WITHDRAWN = `UPDATE additional_payment_request
SET status = 'WITHDRAWN', updated_at = NOW()
WHERE request_id = $1 AND status = 'NOT_PAID'
RETURNING request_id`;
