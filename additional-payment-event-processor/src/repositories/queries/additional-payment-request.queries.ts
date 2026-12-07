export const INSERT_ADDITIONAL_PAYMENT_REQUEST = `INSERT INTO additional_payment_request
(application_id, salesforce_request_id, description, requested_at, currency, amount_pence, items, inbound_payload)
VALUES ($1, $2, $3, $4::date, $5, $6, $7::jsonb, $8::jsonb)
ON CONFLICT (salesforce_request_id) DO NOTHING
RETURNING request_id`;
