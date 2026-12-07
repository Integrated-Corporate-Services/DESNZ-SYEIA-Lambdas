import type { PoolClient } from 'pg';
import {
  FIND_APPLICANT_CONTACT,
  INSERT_NOTIFICATION,
  INSERT_NOTIFICATION_RECIPIENTS,
} from './queries/notification.queries';

const NOTIFICATION_TYPE = 'ADDITIONAL_PAYMENT_REQUESTED';
const NOTIFICATION_TITLE = 'Additional payment requested';
const NOTIFICATION_REFERENCE_TYPE = 'additional_payment_request';

export interface DeliveredNotification {
  notificationId: string;
  type: string;
  referenceType: string;
  recipients: { userId: string; organisationId: string; newValues: Record<string, unknown> }[];
}

// Returns null when there is nobody to notify (no DESNZ ref or no active applicant contact).
export async function notifyAdditionalPaymentRequest(
  client: PoolClient,
  applicationId: string,
  requestId: string,
): Promise<DeliveredNotification | null> {
  const { rows } = await client.query<{ desnzRef: string | null; userId: string | null; organisationId: string | null }>(
    FIND_APPLICANT_CONTACT,
    [applicationId],
  );
  const desnzRef = rows[0]?.desnzRef?.trim();
  const recipients = rows.filter((row) => row.userId && row.organisationId);
  if (!desnzRef || recipients.length === 0) return null;

  const { rows: created } = await client.query<{ notification_id: string }>(INSERT_NOTIFICATION, [
    NOTIFICATION_TYPE,
    NOTIFICATION_TITLE,
    `You have received an additional payment request for application ${desnzRef}.`,
    NOTIFICATION_REFERENCE_TYPE,
    requestId,
    applicationId,
  ]);
  const notificationId = created[0].notification_id;
  const { rows: added } = await client.query<{
    userId: string;
    organisationId: string;
    newValues: Record<string, unknown>;
  }>(INSERT_NOTIFICATION_RECIPIENTS, [
    notificationId,
    recipients.map((row) => row.userId),
    recipients.map((row) => row.organisationId),
  ]);
  return {
    notificationId,
    type: NOTIFICATION_TYPE,
    referenceType: NOTIFICATION_REFERENCE_TYPE,
    recipients: added ?? [],
  };
}
