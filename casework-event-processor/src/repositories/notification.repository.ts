import type { PoolClient } from 'pg';
import {
  FIND_APPLICANT_CONTACT,
  FIND_APPLICATION_STATUS_FOR_UPDATE,
  INSERT_NOTIFICATION,
  INSERT_NOTIFICATION_RECIPIENTS,
  MARK_APPLICATION_FURTHER_INFORMATION_REQUESTED,
} from './queries/notification.queries';

const NOTIFICATION_TYPE = 'FURTHER_INFORMATION_REQUESTED';
const NOTIFICATION_TITLE = 'Further information requested';
const UPDATED_NOTIFICATION_TYPE = 'FURTHER_INFORMATION_REQUEST_UPDATED';
const UPDATED_NOTIFICATION_TITLE = 'Further information request updated';
const NOTIFICATION_REFERENCE_TYPE = 'further_information_request';

export async function markApplicationFurtherInformationRequested(
  client: PoolClient,
  applicationId: string,
): Promise<string | null> {
  const { rows } = await client.query<{ status: string | null }>(FIND_APPLICATION_STATUS_FOR_UPDATE, [applicationId]);
  await client.query(MARK_APPLICATION_FURTHER_INFORMATION_REQUESTED, [applicationId]);
  return rows[0]?.status ?? null;
}

// Wording matches the backend's furtherInformationRequest.content.ts.
function buildMessage(recipientType: string, desnzRef: string, updated: boolean): string {
  if (updated) {
    return `The further information request for application ${desnzRef} has been updated. Check the details.`;
  }
  return recipientType === 'LANDOWNER' || recipientType === 'OBJECTOR'
    ? `A further information request for application ${desnzRef} has been sent to the landowner.`
    : `You have received a further information request for application ${desnzRef}.`;
}

export interface DeliveredNotification {
  notificationId: string;
  type: string;
  referenceType: string;
  referenceId: string;
  recipients: { userId: string; organisationId: string; newValues: Record<string, unknown> }[];
}

// Returns null when there is nobody to notify (no DESNZ ref or no active applicant contact).
export async function notifyFurtherInformationRequest(
  client: PoolClient,
  applicationId: string,
  requestId: string,
  recipientType: string,
  // Set for an amendment: each one gets its own notification, and a retry of the same event reuses it.
  amendmentKey?: string,
): Promise<DeliveredNotification | null> {
  const { rows } = await client.query<{ desnzRef: string | null; userId: string | null; organisationId: string | null }>(
    FIND_APPLICANT_CONTACT,
    [applicationId],
  );
  const desnzRef = rows[0]?.desnzRef?.trim();
  const recipients = rows.filter((row) => row.userId && row.organisationId);
  if (!desnzRef || recipients.length === 0) return null;

  const updated = amendmentKey !== undefined;
  const notificationType = updated ? UPDATED_NOTIFICATION_TYPE : NOTIFICATION_TYPE;
  const { rows: created } = await client.query<{ notification_id: string; referenceId: string }>(INSERT_NOTIFICATION, [
    notificationType,
    updated ? UPDATED_NOTIFICATION_TITLE : NOTIFICATION_TITLE,
    buildMessage(recipientType, desnzRef, updated),
    NOTIFICATION_REFERENCE_TYPE,
    requestId,
    applicationId,
    amendmentKey ?? null,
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
    type: notificationType,
    referenceType: NOTIFICATION_REFERENCE_TYPE,
    referenceId: created[0].referenceId,
    recipients: added ?? [],
  };
}
