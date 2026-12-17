import { EventError } from '../errors';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

export function fail(message: string, code: string): never {
  throw new EventError(message, code, false);
}

export function asRecord(value: unknown, code: string, message: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(message, code);
  }
  return value as Record<string, unknown>;
}

export function asString(value: unknown, code: string, message: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    return fail(message, code);
  }
  return value;
}

export function asOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export function parseJsonRecord(input: string, code: string, message: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    return fail(message, code);
  }
  return asRecord(value, code, message);
}

export function asJsonRecord(value: unknown, code: string, message: string): Record<string, unknown> {
  if (typeof value === 'string') return parseJsonRecord(value, code, message);
  return asRecord(value, code, message);
}

export function isIsoDate(date: string): boolean {
  const parsed = new Date(date);
  return ISO_DATE.test(date) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function isEmail(value: string): boolean {
  return EMAIL.test(value);
}

export function toOptionalIsoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = value.trim().slice(0, 10);
  return isIsoDate(date) ? date : null;
}

export function toOptionalEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim();
  return isEmail(email) ? email : null;
}
