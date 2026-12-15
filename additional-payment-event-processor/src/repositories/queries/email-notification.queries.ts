export const INSERT_PENDING_EMAIL = `INSERT INTO email_notifications
(client_reference, template_id, template_name, recipient_email, channel, purpose_code, status,
 entity_type, entity_id, user_id, correlation_id, personalisation, requested_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid, $10::uuid, $11::uuid, $12::jsonb, NOW())
ON CONFLICT (client_reference) DO NOTHING
RETURNING notification_id`;

export const FIND_PENDING_EMAIL = `SELECT client_reference, template_id, template_name, recipient_email, purpose_code,
  entity_type, entity_id::text AS entity_id, user_id::text AS user_id, correlation_id::text AS correlation_id,
  personalisation, requested_at
FROM email_notifications
WHERE client_reference = $1 AND status = 'pending' AND notify_id IS NULL`;
