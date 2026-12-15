import axios from 'axios';
import { NotifyClient } from 'notifications-node-client';
import { clearNotifyApiKeyCache, getNotifyApiKey } from '../config/notify.config';
import { DELIVERY_DEFAULTS } from '../constants';

export type NotifyErrorKind = 'PERMANENT' | 'RETRYABLE';

export interface NotifyErrorDetails {
  kind: NotifyErrorKind;
  statusCode: number | null;
  message: string;
}

interface NotifyHttpError {
  message?: string;
  code?: string;
  response?: {
    status?: number;
    data?: { errors?: Array<{ error?: string; message?: string }> };
  };
}

const RETRYABLE_CLIENT_ERRORS = [408, 429];

let cached: { apiKey: string; client: NotifyClient } | null = null;

async function getClient(): Promise<NotifyClient> {
  const apiKey = await getNotifyApiKey();
  if (!cached || cached.apiKey !== apiKey) {
    const client = new NotifyClient(apiKey);
    client.setClient(axios.create({ timeout: DELIVERY_DEFAULTS.NOTIFY_REQUEST_TIMEOUT_MS }));
    cached = { apiKey, client };
  }
  return cached.client;
}

export async function sendEmail(
  templateId: string,
  emailAddress: string,
  personalisation: Record<string, unknown>,
  reference: string,
): Promise<string> {
  const client = await getClient();
  const response = await client.sendEmail(templateId, emailAddress, { personalisation, reference });
  const notifyId = response?.data?.id;
  if (!notifyId) {
    throw new Error('GOV.UK Notify accepted the email but returned no notification id');
  }
  return notifyId;
}

export async function findEmailByReference(reference: string): Promise<string | null> {
  const client = await getClient();
  const response = await client.getNotifications('email', undefined, reference);
  const notifications = response?.data?.notifications ?? [];
  return notifications.length > 0 ? notifications[0].id : null;
}

export function classifyNotifyError(error: unknown): NotifyErrorDetails {
  const httpError = (error ?? {}) as NotifyHttpError;
  const statusCode = httpError.response?.status ?? null;
  const notifyMessage = httpError.response?.data?.errors
    ?.map((entry) => entry.message ?? entry.error)
    .filter(Boolean)
    .join('; ');
  const message = (notifyMessage || httpError.message || String(error)).slice(
    0,
    DELIVERY_DEFAULTS.ERROR_MESSAGE_MAX_LENGTH,
  );

  if (statusCode === 403) {
    clearNotifyApiKeyCache();
    cached = null;
    return { kind: 'RETRYABLE', statusCode, message };
  }
  if (statusCode !== null && statusCode >= 400 && statusCode < 500 && !RETRYABLE_CLIENT_ERRORS.includes(statusCode)) {
    return { kind: 'PERMANENT', statusCode, message };
  }
  return { kind: 'RETRYABLE', statusCode, message };
}
