import type { PoolClient } from 'pg';
import { recordWithdrawalInTransaction } from '../services/cpo-objection-command.service';
import type { ParsedCpoObjectionWithdrawalRecordedEvent } from '../types';

export async function handleCpoObjectionWithdrawalRecorded(
  client: PoolClient,
  event: ParsedCpoObjectionWithdrawalRecordedEvent,
): Promise<void> {
  await recordWithdrawalInTransaction(client, event);
}
