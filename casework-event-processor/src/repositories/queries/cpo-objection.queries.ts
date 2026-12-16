// SYEIA-2614: objections and withdrawals recorded in Salesforce, saved in the backend's tables
// (V1.52 cpo_public_objections, V1.55 cpo_objection_source_and_salesforce_ids).

// Held until commit, so a second delivery of the same Salesforce record waits and then finds the committed row.
export const LOCK_SALESFORCE_RECORD = `SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text || ':' || $2::text, 0))`;

// The CPO stays as it is while the objection is saved. Its status is not checked: the case officer records what arrived.
export const LOCK_CPO_APPLICATION = `SELECT application_id, desnz_ref, type
FROM application
WHERE application_id = $1
  AND type = 'CPO'
FOR SHARE`;

export const FIND_SUBMISSION_BY_SALESFORCE_ID = `SELECT submission_id, application_id
FROM cpo_objection_submission
WHERE salesforce_record_id = $1`;

export const INSERT_ADDRESS = `INSERT INTO address (line1, line2, town_city, county, postcode, created_by, updated_by)
VALUES ($1, $2, $3, $4, $5, NULL, NULL)
RETURNING address_id`;

// submitted_at is the date the letter or email was received, at midnight UK time.
export const INSERT_SUBMISSION = `INSERT INTO cpo_objection_submission
(application_id, objector_type, submitter_name, submitter_email, submitter_address_id, objection_details, submitted_at,
 source, salesforce_record_id, recorded_by_salesforce_user_id)
VALUES ($1, $2, $3, $4, $5, $6, ($7::date)::timestamp AT TIME ZONE 'Europe/London', $8, $9, $10)
RETURNING submission_id, submitted_at`;

export const INSERT_OBJECTION = `INSERT INTO cpo_objection (submission_id, objector_name, position)
VALUES ($1, $2, 1)
RETURNING objection_id, objection_reference, objector_name, status`;

export const FIND_WITHDRAWAL_BY_SALESFORCE_ID = `SELECT withdrawal_id
FROM cpo_objection_withdrawal
WHERE salesforce_record_id = $1`;

export const LOCK_OBJECTION_BY_REFERENCE = `SELECT o.objection_id, o.status
FROM cpo_objection o
JOIN cpo_objection_submission s ON s.submission_id = o.submission_id
WHERE s.application_id = $1
  AND o.objection_reference = $2
FOR UPDATE OF o`;

export const INSERT_WITHDRAWAL = `INSERT INTO cpo_objection_withdrawal
(application_id, withdrawn_by_email, reason, withdrawn_at, source, salesforce_record_id, recorded_by_salesforce_user_id)
VALUES ($1, NULL, $2, ($3::date)::timestamp AT TIME ZONE 'Europe/London', $4, $5, $6)
RETURNING withdrawal_id`;

export const INSERT_WITHDRAWAL_ITEM = `INSERT INTO cpo_objection_withdrawal_item (withdrawal_id, objection_id)
VALUES ($1, $2)`;

export const MARK_OBJECTION_WITHDRAWN = `UPDATE cpo_objection
SET status = 'WITHDRAWN'
WHERE objection_id = $1
  AND status = 'SUBMITTED'`;
