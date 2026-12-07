import type { PoolClient } from 'pg';
import type { CreateRequestCommand } from '../domain/request.domain';
import {
  FIND_FURTHER_INFORMATION_REQUEST_BY_EXTERNAL_ID,
  INSERT_FURTHER_INFORMATION_REQUEST,
  LOCK_FURTHER_INFORMATION_REQUEST_BY_EXTERNAL_ID,
  UPDATE_FURTHER_INFORMATION_REQUEST,
} from './queries/request.queries';

export type CreateRequestResult =
  | { requestId: string; outcome: 'created' }
  | { requestId: string; outcome: 'unchanged' }
  | { requestId: string; outcome: 'updated'; changedFields: ('deadline_at' | 'request_text')[]; previousDeadline: string; deadline: string };

export async function createRequest(
  client: PoolClient,
  applicationId: string,
  command: CreateRequestCommand,
): Promise<CreateRequestResult> {
  // Salesforce can resend or amend the same request under a new event id. The lock is held until commit, so a
  // concurrent delivery waits here and then finds the committed row instead of inserting a second one.
  await client.query(LOCK_FURTHER_INFORMATION_REQUEST_BY_EXTERNAL_ID, [applicationId, command.salesforceFirId]);
  const existing = await client.query<{
    further_information_request_id: string;
    deadline_at: string;
    request_text: string;
    salesforce_request_id: string | null;
  }>(FIND_FURTHER_INFORMATION_REQUEST_BY_EXTERNAL_ID, [applicationId, command.salesforceFirId]);
  const row = existing.rows[0];
  if (row) {
    const requestId = row.further_information_request_id;
    const changedFields: ('deadline_at' | 'request_text')[] = [];
    if (row.deadline_at !== command.deadlineAt) changedFields.push('deadline_at');
    if (row.request_text !== command.question) changedFields.push('request_text');
    const requestIdChanged = !!command.salesforceRequestId && command.salesforceRequestId !== row.salesforce_request_id;
    if (changedFields.length === 0 && !requestIdChanged) {
      return { requestId, outcome: 'unchanged' };
    }
    await client.query(UPDATE_FURTHER_INFORMATION_REQUEST, [
      requestId,
      command.deadlineAt,
      command.question,
      command.salesforceRequestId ?? null,
    ]);
    // An id-only change is persisted but is not an amendment, so it raises no audit or notification.
    if (changedFields.length === 0) return { requestId, outcome: 'unchanged' };
    return {
      requestId,
      outcome: 'updated',
      changedFields,
      previousDeadline: row.deadline_at,
      deadline: command.deadlineAt as string,
    };
  }

  const createdAt = command.createdAt ?? new Date();
  const { rows } = await client.query<{ further_information_request_id: string }>(INSERT_FURTHER_INFORMATION_REQUEST, [
    applicationId,
    command.question,
    command.deadlineAt,
    createdAt,
    command.recipientType,
    command.salesforceFirId,
    command.salesforceRequestId ?? null,
  ]);
  const requestId = rows[0].further_information_request_id;

  return { requestId, outcome: 'created' };
}