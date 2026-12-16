import { randomUUID } from 'crypto';
import type { CpoApplicationRow, CpoObjectionRow } from '../repositories/cpo-objection.repository';
import type { CpoObjectionRecordedPayload } from '../types';

// SYEIA-2614: the CPO_OBJECTION_SUBMITTED event that tells Salesforce the OBJ- reference of an objection it recorded.
// Same shape as the backend's buildCpoObjectionSubmittedEvent (desnz-syeia-backend-beta
// src/integrations/salesforce/builders/cpo-objection.builder.ts), with the Salesforce record so Salesforce updates
// that record instead of creating a new one.

export const CPO_OBJECTION_SUBMITTED = 'CPO_OBJECTION_SUBMITTED';

export const cpoObjectionSubmittedIdempotencyKey = (submissionId: string): string => `${CPO_OBJECTION_SUBMITTED}:${submissionId}`;

export interface RecordedObjectionEventInput {
  application: CpoApplicationRow;
  submissionId: string;
  submittedAt: Date;
  objection: CpoObjectionRow;
  payload: CpoObjectionRecordedPayload;
  correlationId: string | null;
}

export function buildCpoObjectionSubmittedEvent(input: RecordedObjectionEventInput) {
  const { application, objection, payload } = input;
  return {
    eventId: randomUUID(),
    eventType: CPO_OBJECTION_SUBMITTED,
    correlationId: input.correlationId || randomUUID(),
    occurredAt: new Date().toISOString(),
    applicationId: application.application_id,
    desnzRef: application.desnz_ref || null,
    formType: application.type,
    submission: {
      submissionId: input.submissionId,
      source: payload.source,
      salesforceRecordId: payload.salesforceObjectionId,
      dateSubmitted: new Date(input.submittedAt).toISOString(),
      objectorType: payload.objectorType,
      contact: {
        name: payload.contact.name,
        email: payload.contact.email,
        organisationName: payload.contact.organisationName,
        address: payload.contact.address,
      },
      objectionSummary: payload.objectionSummary,
      hasSupportingDocuments: false,
      documents: [],
    },
    objections: [
      {
        objectionId: objection.objection_id,
        objectionReference: objection.objection_reference,
        objectorName: objection.objector_name,
        status: 'LIVE',
      },
    ],
  };
}
