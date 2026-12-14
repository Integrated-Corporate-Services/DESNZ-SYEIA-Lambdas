import type { PoolClient } from 'pg';
import { WITHDRAWAL_NOTIFICATION } from '../constants/withdrawal.constants';
import {
  FIND_APPLICANT_CONTACT,
  INSERT_NOTIFICATION,
  INSERT_NOTIFICATION_RECIPIENTS,
} from './queries/notification.queries';

const REQUEST_NOTIFICATION_TYPE = 'ADDITIONAL_PAYMENT_REQUESTED';
const REQUEST_NOTIFICATION_TITLE = 'Additional payment requested';
const NOTIFICATION_REFERENCE_TYPE = 'additional_payment_request';

export interface ApplicantContact {
  desnzRef: string | null;
  applicationType: string | null;
  userId: string | null;
  organisationId: string | null;
  email: string | null;
  fullName: string | null;
}

export interface NotificationRecipient {
  userId: string;
  organisationId: string;
  newValues: Record<string, unknown>;
}

export interface DeliveredNotification {
  notificationId: string;
  type: string;
  referenceType: string;
  recipients: NotificationRecipient[];
}

export async function findApplicantContacts(client: PoolClient, applicationId: string): Promise<ApplicantContact[]> {
  const { rows } = await client.query<ApplicantContact>(FIND_APPLICANT_CONTACT, [applicationId]);
  return rows;
}

async function insertNotification(
  client: PoolClient,
  notification: { type: string; title: string; message: string; requestId: string; applicationId: string },
  recipients: { userId: string; organisationId: string }[],
): Promise<DeliveredNotification> {
  const { rows: created } = await client.query<{ notification_id: string }>(INSERT_NOTIFICATION, [
    notification.type,
    notification.title,
    notification.message,
    NOTIFICATION_REFERENCE_TYPE,
    notification.requestId,
    notification.applicationId,
  ]);
  const notificationId = created[0].notification_id;
  const { rows: added } = await client.query<NotificationRecipient>(INSERT_NOTIFICATION_RECIPIENTS, [
    notificationId,
    recipients.map((recipient) => recipient.userId),
    recipients.map((recipient) => recipient.organisationId),
  ]);
  return { notificationId, type: notification.type, referenceType: NOTIFICATION_REFERENCE_TYPE, recipients: added ?? [] };
}

function activeRecipients(contacts: ApplicantContact[]): { userId: string; organisationId: string }[] {
  return contacts
    .filter((contact) => contact.userId && contact.organisationId)
    .map((contact) => ({ userId: contact.userId as string, organisationId: contact.organisationId as string }));
}

export async function notifyAdditionalPaymentRequest(
  client: PoolClient,
  applicationId: string,
  requestId: string,
): Promise<DeliveredNotification | null> {
  const contacts = await findApplicantContacts(client, applicationId);
  const desnzRef = contacts[0]?.desnzRef?.trim();
  const recipients = activeRecipients(contacts);
  if (!desnzRef || recipients.length === 0) return null;

  return insertNotification(
    client,
    {
      type: REQUEST_NOTIFICATION_TYPE,
      title: REQUEST_NOTIFICATION_TITLE,
      message: `You have received an additional payment request for application ${desnzRef}.`,
      requestId,
      applicationId,
    },
    recipients,
  );
}

export async function insertWithdrawalNotification(
  client: PoolClient,
  applicationId: string,
  requestId: string,
  desnzRef: string,
  contacts: ApplicantContact[],
): Promise<DeliveredNotification | null> {
  const recipients = activeRecipients(contacts);
  if (recipients.length === 0) return null;
  return insertNotification(
    client,
    {
      type: WITHDRAWAL_NOTIFICATION.TYPE,
      title: WITHDRAWAL_NOTIFICATION.title(desnzRef),
      message: WITHDRAWAL_NOTIFICATION.MESSAGE,
      requestId,
      applicationId,
    },
    recipients,
  );
}
