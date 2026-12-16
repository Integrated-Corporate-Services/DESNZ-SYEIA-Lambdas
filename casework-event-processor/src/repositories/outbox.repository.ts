import type { PoolClient } from 'pg';
import { INSERT_APPLICATION_OUTBOX_EVENT } from './queries/outbox.queries';

export interface OutboxEventInput {
  applicationId: string;
  eventType: string;
  payload: object;
  idempotencyKey: string;
}

// Written through the event's transaction client, so the outbox row commits only with the change it describes.
export async function insertApplicationOutboxEvent(client: PoolClient, event: OutboxEventInput): Promise<string> {
  const { rows } = await client.query<{ outbox_id: string }>(INSERT_APPLICATION_OUTBOX_EVENT, [
    event.applicationId,
    event.eventType,
    JSON.stringify(event.payload),
    event.idempotencyKey,
  ]);
  return rows[0].outbox_id;
}
