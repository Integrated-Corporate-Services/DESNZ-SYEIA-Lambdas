import type { PoolClient } from 'pg';
import { WITHDRAWAL_EMAIL } from '../constants/withdrawal.constants';
import { FIND_PENDING_EMAIL, INSERT_PENDING_EMAIL } from './queries/email-notification.queries';

export interface PendingEmail {
  reference: string;
  templateId: string;
  templateName: string;
  emailAddress: string;
  purposeCode: string;
  entityType: string;
  entityId: string;
  userId: string | null;
  correlationId: string;
  personalisation: Record<string, unknown>;
  requestedAt: Date;
}

interface PendingEmailRow {
  client_reference: string;
  template_id: string;
  template_name: string;
  recipient_email: string;
  purpose_code: string;
  entity_type: string;
  entity_id: string;
  user_id: string | null;
  correlation_id: string;
  personalisation: Record<string, unknown>;
  requested_at: Date;
}

export async function insertPendingEmail(client: PoolClient, email: PendingEmail): Promise<boolean> {
  const { rowCount } = await client.query(INSERT_PENDING_EMAIL, [
    email.reference,
    email.templateId,
    email.templateName,
    email.emailAddress,
    WITHDRAWAL_EMAIL.CHANNEL,
    email.purposeCode,
    WITHDRAWAL_EMAIL.PENDING_STATUS,
    email.entityType,
    email.entityId,
    email.userId,
    email.correlationId,
    JSON.stringify(email.personalisation),
  ]);
  return (rowCount ?? 0) > 0;
}

export async function findPendingEmail(client: PoolClient, reference: string): Promise<PendingEmail | null> {
  const { rows } = await client.query<PendingEmailRow>(FIND_PENDING_EMAIL, [reference]);
  const row = rows[0];
  if (!row) return null;
  return {
    reference: row.client_reference,
    templateId: row.template_id,
    templateName: row.template_name,
    emailAddress: row.recipient_email,
    purposeCode: row.purpose_code,
    entityType: row.entity_type,
    entityId: row.entity_id,
    userId: row.user_id,
    correlationId: row.correlation_id,
    personalisation: row.personalisation,
    requestedAt: new Date(row.requested_at),
  };
}
