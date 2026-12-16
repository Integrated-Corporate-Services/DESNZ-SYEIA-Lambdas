import type { PoolClient } from 'pg';
import {
  FIND_SUBMISSION_BY_SALESFORCE_ID,
  FIND_WITHDRAWAL_BY_SALESFORCE_ID,
  INSERT_ADDRESS,
  INSERT_OBJECTION,
  INSERT_SUBMISSION,
  INSERT_WITHDRAWAL,
  INSERT_WITHDRAWAL_ITEM,
  LOCK_CPO_APPLICATION,
  LOCK_OBJECTION_BY_REFERENCE,
  LOCK_SALESFORCE_RECORD,
  MARK_OBJECTION_WITHDRAWN,
} from './queries/cpo-objection.queries';
import type { CpoObjectionAddress, CpoObjectionSource } from '../types';

export interface CpoApplicationRow {
  application_id: string;
  desnz_ref: string | null;
  type: string;
}

export interface CpoObjectionRow {
  objection_id: string;
  objection_reference: string;
  objector_name: string;
  status: string;
}

export interface NewRecordedSubmission {
  applicationId: string;
  objectorType: string;
  name: string;
  email: string | null;
  addressId: string;
  objectionSummary: string;
  dateSubmitted: string;
  source: CpoObjectionSource;
  salesforceRecordId: string;
  recordedBy: string | null;
}

export interface NewRecordedWithdrawal {
  applicationId: string;
  reason: string | null;
  dateSubmitted: string;
  source: CpoObjectionSource;
  salesforceRecordId: string;
  recordedBy: string | null;
}

export async function lockSalesforceRecord(client: PoolClient, applicationId: string, salesforceRecordId: string): Promise<void> {
  await client.query(LOCK_SALESFORCE_RECORD, [applicationId, salesforceRecordId]);
}

/** The CPO, locked until the transaction ends; null when there is no CPO with this ID. */
export async function lockCpoApplication(client: PoolClient, applicationId: string): Promise<CpoApplicationRow | null> {
  const { rows } = await client.query<CpoApplicationRow>(LOCK_CPO_APPLICATION, [applicationId]);
  return rows[0] ?? null;
}

export async function findSubmissionBySalesforceId(
  client: PoolClient,
  salesforceRecordId: string,
): Promise<{ submission_id: string; application_id: string } | null> {
  const { rows } = await client.query<{ submission_id: string; application_id: string }>(FIND_SUBMISSION_BY_SALESFORCE_ID, [
    salesforceRecordId,
  ]);
  return rows[0] ?? null;
}

export async function insertAddress(client: PoolClient, address: CpoObjectionAddress): Promise<string> {
  const { rows } = await client.query<{ address_id: string }>(INSERT_ADDRESS, [
    address.line1,
    address.line2,
    address.townCity,
    address.county,
    address.postcode,
  ]);
  return rows[0].address_id;
}

export async function insertSubmission(
  client: PoolClient,
  submission: NewRecordedSubmission,
): Promise<{ submission_id: string; submitted_at: Date }> {
  const { rows } = await client.query<{ submission_id: string; submitted_at: Date }>(INSERT_SUBMISSION, [
    submission.applicationId,
    submission.objectorType,
    submission.name,
    submission.email,
    submission.addressId,
    submission.objectionSummary,
    submission.dateSubmitted,
    submission.source,
    submission.salesforceRecordId,
    submission.recordedBy,
  ]);
  return rows[0];
}

/** The submission's one objection; its OBJ- reference comes from the column default. */
export async function insertObjection(client: PoolClient, submissionId: string, objectorName: string): Promise<CpoObjectionRow> {
  const { rows } = await client.query<CpoObjectionRow>(INSERT_OBJECTION, [submissionId, objectorName]);
  return rows[0];
}

export async function findWithdrawalBySalesforceId(client: PoolClient, salesforceRecordId: string): Promise<string | null> {
  const { rows } = await client.query<{ withdrawal_id: string }>(FIND_WITHDRAWAL_BY_SALESFORCE_ID, [salesforceRecordId]);
  return rows[0]?.withdrawal_id ?? null;
}

/** The objection on this CPO, locked until the transaction ends; null when the reference is not on it. */
export async function lockObjectionByReference(
  client: PoolClient,
  applicationId: string,
  objectionReference: string,
): Promise<{ objection_id: string; status: string } | null> {
  const { rows } = await client.query<{ objection_id: string; status: string }>(LOCK_OBJECTION_BY_REFERENCE, [
    applicationId,
    objectionReference,
  ]);
  return rows[0] ?? null;
}

/** Records the withdrawal of one objection and marks it WITHDRAWN. */
export async function withdrawObjection(client: PoolClient, objectionId: string, withdrawal: NewRecordedWithdrawal): Promise<string> {
  const { rows } = await client.query<{ withdrawal_id: string }>(INSERT_WITHDRAWAL, [
    withdrawal.applicationId,
    withdrawal.reason,
    withdrawal.dateSubmitted,
    withdrawal.source,
    withdrawal.salesforceRecordId,
    withdrawal.recordedBy,
  ]);
  const withdrawalId = rows[0].withdrawal_id;
  await client.query(INSERT_WITHDRAWAL_ITEM, [withdrawalId, objectionId]);
  await client.query(MARK_OBJECTION_WITHDRAWN, [objectionId]);
  return withdrawalId;
}
