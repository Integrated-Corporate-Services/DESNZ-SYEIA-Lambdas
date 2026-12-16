import type { PoolClient } from 'pg';
import { recordObjectionInTransaction } from '../services/cpo-objection-command.service';
import type { ParsedCpoObjectionRecordedEvent } from '../types';

export async function handleCpoObjectionRecorded(client: PoolClient, event: ParsedCpoObjectionRecordedEvent): Promise<void> {
  await recordObjectionInTransaction(client, event);
}
