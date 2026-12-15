export const MESSAGE_SCHEMA_VERSION = 1;

export const MESSAGE_CHANNEL = {
  EMAIL: 'EMAIL',
} as const;

export const SUPPORTED_ENTITY_TYPES = ['application'] as const;

export const EMAIL_STATUS = {
  PENDING: 'pending',
  SENDING: 'sending',
  PERMANENT_FAILURE: 'permanent-failure',
  TEMPORARY_FAILURE: 'temporary-failure',
  TECHNICAL_FAILURE: 'technical-failure',
} as const;

export const FAILURE_CODE = {
  PERMANENT: 'PERM_FAIL',
  TEMPORARY: 'TEMP_FAIL',
  NOT_ELIGIBLE: 'NOT_ELIGIBLE',
  MESSAGE_MISMATCH: 'MESSAGE_MISMATCH',
} as const;

export const PAYMENT_RULES = {
  SUCCESSFUL_STATUSES: ['success', 'completed', 'confirmed', 'captured', 'settled'],
  BANK_TRANSFER_PROVIDERS: ['bacs', 'bank_transfer'],
  UNUSABLE_STATUSES: ['failed', 'cancelled', 'refunded', 'expired'],
} as const;

export const APPLICATION_STATUS_NOT_ELIGIBLE = ['DRAFT', 'WITHDRAWN'] as const;

export const DELIVERY_DEFAULTS = {
  CLAIM_TIMEOUT_MINUTES: 5,
  NOTIFY_REQUEST_TIMEOUT_MS: 10_000,
  NOTIFY_API_KEY_CACHE_MS: 15 * 60 * 1000,
  ERROR_MESSAGE_MAX_LENGTH: 500,
  REFERENCE_MAX_LENGTH: 255,
  EMAIL_ADDRESS_MAX_LENGTH: 254,
} as const;

export const DELIVERY_ENV = {
  NOTIFY_API_KEY: 'NOTIFY_API_KEY',
  NOTIFY_API_KEY_PARAMETER: 'NOTIFY_API_KEY_PARAMETER',
} as const;
