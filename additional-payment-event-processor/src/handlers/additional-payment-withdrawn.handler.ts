import type { PoolClient } from 'pg';
import type { OutboundEmail } from '../services/withdrawal-email.service';
import { resumeWithdrawalEmail, withdrawAdditionalPaymentRequest } from '../services/withdrawal.service';
import type { ParsedAdditionalPaymentWithdrawnEvent } from '../types';

export async function handleAdditionalPaymentWithdrawn(
  client: PoolClient,
  event: ParsedAdditionalPaymentWithdrawnEvent,
): Promise<OutboundEmail[]> {
  return withdrawAdditionalPaymentRequest(client, event);
}

export async function resumeAdditionalPaymentWithdrawn(
  client: PoolClient,
  event: ParsedAdditionalPaymentWithdrawnEvent,
): Promise<OutboundEmail[]> {
  return resumeWithdrawalEmail(client, event);
}
