// Same row the backend writes (salesforce-outbox.queries.ts); the rds-to-salesforce relay sends it to Salesforce.
export const INSERT_APPLICATION_OUTBOX_EVENT = `INSERT INTO application_outbox (application_id, event_type, payload_snapshot_json, idempotency_key)
VALUES ($1, $2, $3, $4)
RETURNING outbox_id`;
