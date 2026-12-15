import { DELIVERY_DEFAULTS, MESSAGE_CHANNEL, MESSAGE_SCHEMA_VERSION, SUPPORTED_ENTITY_TYPES } from '../constants';
import { FatalEventError } from '../errors';
import type { NotifyEmailMessage } from '../types';
import { isPlainObject } from '../util/common';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUIRED_STRINGS = ['templateId', 'templateName', 'reference', 'purposeCode', 'entityType'] as const;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isValidEmailAddress(value: string): boolean {
  if (value.length === 0 || value.length > DELIVERY_DEFAULTS.EMAIL_ADDRESS_MAX_LENGTH) return false;
  if (/\s/.test(value)) return false;
  const at = value.indexOf('@');
  if (at <= 0 || at !== value.lastIndexOf('@')) return false;
  const labels = value.slice(at + 1).split('.');
  return labels.length > 1 && labels.every((label) => label.length > 0);
}

export function parseNotifyEmailMessage(body: string): NotifyEmailMessage {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    throw new FatalEventError('Message body is not valid JSON');
  }
  if (!isPlainObject(raw)) {
    throw new FatalEventError('Message body must be a JSON object');
  }

  const problems: string[] = [];
  if (raw.schemaVersion !== MESSAGE_SCHEMA_VERSION) problems.push(`schemaVersion must be ${MESSAGE_SCHEMA_VERSION}`);
  if (raw.channel !== MESSAGE_CHANNEL.EMAIL) problems.push(`channel must be ${MESSAGE_CHANNEL.EMAIL}`);
  for (const field of REQUIRED_STRINGS) {
    if (!isNonEmptyString(raw[field])) problems.push(`${field} is required`);
  }
  if (isNonEmptyString(raw.reference) && raw.reference.length > DELIVERY_DEFAULTS.REFERENCE_MAX_LENGTH) {
    problems.push(`reference must be at most ${DELIVERY_DEFAULTS.REFERENCE_MAX_LENGTH} characters`);
  }
  if (isNonEmptyString(raw.entityType) && !(SUPPORTED_ENTITY_TYPES as readonly string[]).includes(raw.entityType)) {
    problems.push(`entityType must be one of ${SUPPORTED_ENTITY_TYPES.join(', ')}`);
  }
  if (typeof raw.emailAddress !== 'string' || !isValidEmailAddress(raw.emailAddress.trim())) {
    problems.push('emailAddress is not a valid email address');
  }
  if (typeof raw.entityId !== 'string' || !UUID_PATTERN.test(raw.entityId)) problems.push('entityId must be a UUID');
  if (typeof raw.correlationId !== 'string' || !UUID_PATTERN.test(raw.correlationId)) {
    problems.push('correlationId must be a UUID');
  }
  if (!isPlainObject(raw.personalisation)) problems.push('personalisation must be an object');
  if (raw.userId !== undefined && !isNonEmptyString(raw.userId)) problems.push('userId must be a non-empty string');
  if (typeof raw.requestedAt !== 'string' || Number.isNaN(Date.parse(raw.requestedAt))) {
    problems.push('requestedAt must be an ISO date-time');
  }

  if (problems.length > 0) {
    throw new FatalEventError(`Invalid notify email message: ${problems.join('; ')}`);
  }
  return raw as unknown as NotifyEmailMessage;
}
