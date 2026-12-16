import type { PoolClient } from 'pg';
import { EventError } from '../errors';
import {
  findSubmissionBySalesforceId,
  findWithdrawalBySalesforceId,
  insertAddress,
  insertObjection,
  insertSubmission,
  lockCpoApplication,
  lockObjectionByReference,
  lockSalesforceRecord,
  withdrawObjection,
} from '../repositories/cpo-objection.repository';
import { insertAuditEvent } from '../repositories/audit.repository';
import { insertApplicationOutboxEvent } from '../repositories/outbox.repository';
import {
  buildCpoObjectionSubmittedEvent,
  CPO_OBJECTION_SUBMITTED,
  cpoObjectionSubmittedIdempotencyKey,
} from './cpo-objection-event.builder';
import type { ParsedCpoObjectionRecordedEvent, ParsedCpoObjectionWithdrawalRecordedEvent } from '../types';

// SYEIA-2614: objections and withdrawals a case officer records in Salesforce (SYEIA-2968, SYEIA-2971), saved in the
// event's transaction with their audit rows. Audit rows hold IDs, references and sources only, never names, emails,
// addresses or objection text.

const OBJECTION_RESOURCE_TYPE = 'cpo_objection';

export type RecordOutcome = 'created' | 'unchanged';

const auditMetadata = (event: ParsedCpoObjectionRecordedEvent | ParsedCpoObjectionWithdrawalRecordedEvent) => ({
  sourceEventId: event.sourceEventId,
  caseId: event.caseId,
  applicationType: event.applicationType,
  salesforceUserId: event.createdById,
});

/**
 * Saves the objection with Source Email or Letter, so the applicant sees it (SYEIA-2791), and writes the
 * CPO_OBJECTION_SUBMITTED outbox row that gives Salesforce its OBJ- reference. The same Salesforce record sent again,
 * under any event ID, changes nothing.
 */
export async function recordObjectionInTransaction(
  client: PoolClient,
  event: ParsedCpoObjectionRecordedEvent,
): Promise<RecordOutcome> {
  const { applicationId, payload } = event;
  await lockSalesforceRecord(client, applicationId, payload.salesforceObjectionId);
  const existing = await findSubmissionBySalesforceId(client, payload.salesforceObjectionId);
  if (existing) {
    if (existing.application_id !== applicationId) {
      throw new EventError('Salesforce objection is already recorded on another application', 'CPO_OBJECTION_APPLICATION_MISMATCH', false);
    }
    return 'unchanged';
  }

  const application = await lockCpoApplication(client, applicationId);
  if (!application) throw new EventError('CPO application not found', 'CPO_APPLICATION_NOT_FOUND', false);

  const addressId = await insertAddress(client, payload.contact.address);
  const submission = await insertSubmission(client, {
    applicationId,
    objectorType: payload.objectorType,
    name: payload.contact.name,
    email: payload.contact.email,
    addressId,
    objectionSummary: payload.objectionSummary,
    dateSubmitted: payload.dateSubmitted,
    source: payload.source,
    salesforceRecordId: payload.salesforceObjectionId,
    recordedBy: event.createdById,
  });
  const objection = await insertObjection(client, submission.submission_id, payload.objectorName);

  await insertAuditEvent(client, {
    eventCategory: 'data_access',
    eventType: 'data.created',
    action: 'create',
    resourceType: OBJECTION_RESOURCE_TYPE,
    resourceId: objection.objection_id,
    parentResourceType: 'application',
    parentResourceId: applicationId,
    correlationId: event.correlationId,
    metadata: {
      ...auditMetadata(event),
      objectionReference: objection.objection_reference,
      submissionId: submission.submission_id,
      source: payload.source,
      salesforceObjectionId: payload.salesforceObjectionId,
    },
  });

  await insertApplicationOutboxEvent(client, {
    applicationId,
    eventType: CPO_OBJECTION_SUBMITTED,
    payload: buildCpoObjectionSubmittedEvent({
      application,
      submissionId: submission.submission_id,
      submittedAt: submission.submitted_at,
      objection,
      payload,
      correlationId: event.correlationId,
    }),
    idempotencyKey: cpoObjectionSubmittedIdempotencyKey(submission.submission_id),
  });
  return 'created';
}

/**
 * Withdraws one live objection, made online or recorded in Salesforce, with the Source, date and reason (SYEIA-2971).
 * It then leaves the public withdraw list. Nothing is sent back to Salesforce, which already holds the withdrawal.
 */
export async function recordWithdrawalInTransaction(
  client: PoolClient,
  event: ParsedCpoObjectionWithdrawalRecordedEvent,
): Promise<RecordOutcome> {
  const { applicationId, payload } = event;
  await lockSalesforceRecord(client, applicationId, payload.salesforceWithdrawalId);
  if (await findWithdrawalBySalesforceId(client, payload.salesforceWithdrawalId)) return 'unchanged';

  const objection = await lockObjectionByReference(client, applicationId, payload.objectionReference);
  if (!objection) throw new EventError('Objection not found on this application', 'CPO_OBJECTION_NOT_FOUND', false);
  if (objection.status !== 'SUBMITTED') {
    throw new EventError('Objection is already withdrawn', 'CPO_OBJECTION_ALREADY_WITHDRAWN', false);
  }

  const withdrawalId = await withdrawObjection(client, objection.objection_id, {
    applicationId,
    reason: payload.reason,
    dateSubmitted: payload.dateSubmitted,
    source: payload.source,
    salesforceRecordId: payload.salesforceWithdrawalId,
    recordedBy: event.createdById,
  });

  await insertAuditEvent(client, {
    eventCategory: 'data_access',
    eventType: 'data.updated',
    action: 'update',
    resourceType: OBJECTION_RESOURCE_TYPE,
    resourceId: objection.objection_id,
    parentResourceType: 'application',
    parentResourceId: applicationId,
    correlationId: event.correlationId,
    previousValues: { status: 'SUBMITTED' },
    newValues: { status: 'WITHDRAWN' },
    changeSummary: { fields_updated: ['status'] },
    metadata: {
      ...auditMetadata(event),
      objectionReference: payload.objectionReference,
      withdrawalId,
      source: payload.source,
      salesforceWithdrawalId: payload.salesforceWithdrawalId,
      reasonGiven: payload.reason !== null,
    },
  });
  return 'created';
}
