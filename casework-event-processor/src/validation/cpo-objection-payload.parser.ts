import { EventError } from '../errors';
import { CPO_OBJECTION_LIMITS, CPO_OBJECTION_SOURCES, CPO_OBJECTOR_TYPES } from '../constants';
import type {
  CpoObjectionAddress,
  CpoObjectionRecordedPayload,
  CpoObjectionSource,
  CpoObjectionWithdrawalRecordedPayload,
} from '../types';

// SYEIA-2614: Payload__c of the objection events a case officer records in Salesforce (SYEIA-2968, SYEIA-2971).
// Messages name the field only, never its value, because the values are personal data.

const PAYLOAD_ERROR = 'INVALID_CPO_OBJECTION_PAYLOAD';
const OBJECTION_REFERENCE_PATTERN = /^OBJ-\d{6,}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function fail(message: string): never {
  throw new EventError(message, PAYLOAD_ERROR, false);
}

function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail(`${field} is required`);
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, field: string, maxLength?: number): string {
  if (typeof value !== 'string' || value.trim() === '') return fail(`${field} is required`);
  const text = value.trim();
  if (maxLength !== undefined && text.length > maxLength) return fail(`${field} must be ${maxLength} characters or fewer`);
  return text;
}

function optionalText(value: unknown, field: string, maxLength?: number): string | null {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) return null;
  return requiredText(value, field, maxLength);
}

function parseSource(value: unknown): CpoObjectionSource {
  const source = requiredText(value, 'source').toUpperCase();
  if (!(CPO_OBJECTION_SOURCES as readonly string[]).includes(source)) return fail('source must be EMAIL or LETTER');
  return source as CpoObjectionSource;
}

/** Today's date in the UK, where the case officer records the date received. */
function ukToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now);
}

/** The date the letter or email was received: a real date, not in the future (SYEIA-2968 AC7, SYEIA-2971 AC3). */
function parseDateSubmitted(value: unknown, now: Date): string {
  const date = requiredText(value, 'dateSubmitted');
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!DATE_PATTERN.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return fail('dateSubmitted must be a valid YYYY-MM-DD date');
  }
  if (date > ukToday(now)) return fail('dateSubmitted must not be in the future');
  return date;
}

function parseAddress(value: unknown): CpoObjectionAddress {
  const address = asRecord(value, 'contact.address');
  return {
    line1: requiredText(address.line1, 'contact.address.line1', CPO_OBJECTION_LIMITS.NAME_MAX_LENGTH),
    line2: optionalText(address.line2, 'contact.address.line2', CPO_OBJECTION_LIMITS.NAME_MAX_LENGTH),
    townCity: requiredText(address.townCity, 'contact.address.townCity', CPO_OBJECTION_LIMITS.NAME_MAX_LENGTH),
    county: optionalText(address.county, 'contact.address.county', CPO_OBJECTION_LIMITS.NAME_MAX_LENGTH),
    postcode: requiredText(address.postcode, 'contact.address.postcode', CPO_OBJECTION_LIMITS.NAME_MAX_LENGTH),
  };
}

/** One @, no spaces, and a dot inside the domain. Checked without a regular expression, so long input cannot slow it. */
function isEmailAddress(value: string): boolean {
  const at = value.indexOf('@');
  if (at <= 0 || at !== value.lastIndexOf('@') || /\s/.test(value)) return false;
  const domain = value.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  return dot > 0 && dot < domain.length - 1;
}

function parseEmail(value: unknown, source: CpoObjectionSource): string | null {
  const email = optionalText(value, 'contact.email', CPO_OBJECTION_LIMITS.EMAIL_MAX_LENGTH);
  // A letter may come without an email address; an objection sent by email always has one.
  if (!email) return source === 'EMAIL' ? fail('contact.email is required when the source is EMAIL') : null;
  if (!isEmailAddress(email)) return fail('contact.email must be an email address');
  return email;
}

export function parseCpoObjectionRecordedPayload(payload: Record<string, unknown>, now = new Date()): CpoObjectionRecordedPayload {
  const source = parseSource(payload.source);
  const objectorType = requiredText(payload.objectorType, 'objectorType');
  if (!(CPO_OBJECTOR_TYPES as readonly string[]).includes(objectorType)) {
    return fail('objectorType must be myself, organisation or representative');
  }
  const contact = asRecord(payload.contact, 'contact');
  const name = requiredText(contact.name, 'contact.name', CPO_OBJECTION_LIMITS.NAME_MAX_LENGTH);
  const organisationName =
    objectorType === 'organisation'
      ? requiredText(contact.organisationName, 'contact.organisationName', CPO_OBJECTION_LIMITS.NAME_MAX_LENGTH)
      : null;
  // An organisation objects in its own name, and "Myself" objects as the contact unless another name is given,
  // as in the public journey; a representative names the person, group or organisation represented.
  const objectorName =
    organisationName ??
    (objectorType === 'myself'
      ? (optionalText(payload.objectorName, 'objectorName', CPO_OBJECTION_LIMITS.NAME_MAX_LENGTH) ?? name)
      : requiredText(payload.objectorName, 'objectorName', CPO_OBJECTION_LIMITS.NAME_MAX_LENGTH));

  return {
    salesforceObjectionId: requiredText(payload.salesforceObjectionId, 'salesforceObjectionId', CPO_OBJECTION_LIMITS.SALESFORCE_ID_MAX_LENGTH),
    source,
    dateSubmitted: parseDateSubmitted(payload.dateSubmitted, now),
    objectorType,
    contact: { name, email: parseEmail(contact.email, source), organisationName, address: parseAddress(contact.address) },
    objectorName,
    objectionSummary: requiredText(payload.objectionSummary, 'objectionSummary', CPO_OBJECTION_LIMITS.OBJECTION_SUMMARY_MAX_LENGTH),
  };
}

export function parseCpoObjectionWithdrawalRecordedPayload(
  payload: Record<string, unknown>,
  now = new Date(),
): CpoObjectionWithdrawalRecordedPayload {
  const objectionReference = requiredText(payload.objectionReference, 'objectionReference').toUpperCase();
  if (!OBJECTION_REFERENCE_PATTERN.test(objectionReference)) return fail('objectionReference must look like OBJ-000001');
  return {
    salesforceWithdrawalId: requiredText(payload.salesforceWithdrawalId, 'salesforceWithdrawalId', CPO_OBJECTION_LIMITS.SALESFORCE_ID_MAX_LENGTH),
    objectionReference,
    source: parseSource(payload.source),
    dateSubmitted: parseDateSubmitted(payload.dateSubmitted, now),
    reason: optionalText(payload.reason, 'reason', CPO_OBJECTION_LIMITS.WITHDRAWAL_REASON_MAX_LENGTH),
  };
}
