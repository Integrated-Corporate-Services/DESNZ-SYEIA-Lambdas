jest.mock('../../src/util/logger', () => ({
  createLogger: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

import { FatalEventError, RetryableProcessingError } from '../../src/errors';
import { createEmailDeliveryService, notEligibleReason } from '../../src/services/emailDelivery.service';
import type { NotifyErrorDetails } from '../../src/clients/notify.client';
import type { ApplicationEligibility, EmailNotificationRow, NotifyEmailMessage } from '../../src/types';

const REFERENCE = 'app-submitted-0f2917d9-45aa-4605-8df5-ebae04c2bc25-0123456789abcdef';
const APPLICATION_ID = '0f2917d9-45aa-4605-8df5-ebae04c2bc25';

const MESSAGE: NotifyEmailMessage = {
  schemaVersion: 1,
  channel: 'EMAIL',
  templateId: 'template-s37',
  templateName: 'S37 Application Submitted',
  emailAddress: 'Applicant@Example.invalid',
  personalisation: { applicant_name: 'From Message' },
  reference: REFERENCE,
  purposeCode: 'APPLICATION',
  entityType: 'application',
  entityId: APPLICATION_ID,
  correlationId: '4b8e3c1a-1111-4222-8333-444455556666',
  requestedAt: '2026-12-09T10:15:00.000Z',
};

function record(overrides: Partial<EmailNotificationRow> = {}): EmailNotificationRow {
  return {
    notification_id: 'record-1',
    client_reference: REFERENCE,
    template_id: 'template-s37',
    recipient_email: 'applicant@example.invalid',
    status: 'pending',
    notify_id: null,
    personalisation: { applicant_name: 'From Record' },
    entity_id: APPLICATION_ID,
    failure_code: null,
    error_message: null,
    ...overrides,
  };
}

const ELIGIBLE_CARD: ApplicationEligibility = { status: 'SUBMITTED', hasSuccessfulPayment: true, hasBankTransferPayment: false };

function setup() {
  const emails = {
    findByReference: jest.fn().mockResolvedValue(record()),
    claimForSending: jest.fn().mockResolvedValue({ previousStatus: 'pending', previousAttempts: 0 }),
    markSent: jest.fn().mockResolvedValue(undefined),
    releaseForRetry: jest.fn().mockResolvedValue(undefined),
    markPermanentFailure: jest.fn().mockResolvedValue(undefined),
    recordProblem: jest.fn().mockResolvedValue(undefined),
  };
  const applications = { findSubmissionEligibility: jest.fn().mockResolvedValue(ELIGIBLE_CARD) };
  const notify = {
    sendEmail: jest.fn().mockResolvedValue('notify-1'),
    findEmailByReference: jest.fn().mockResolvedValue(null),
    classifyNotifyError: jest.fn((): NotifyErrorDetails => ({ kind: 'RETRYABLE', statusCode: 500, message: 'server error' })),
  };
  const service = createEmailDeliveryService({ emails, applications, notify, claimTimeoutMinutes: 7 });
  return { emails, applications, notify, service };
}

describe('EmailDeliveryService.deliver: happy path', () => {
  it('claims the record, sends through Notify with the stored details, and records the Notify id', async () => {
    const { emails, notify, service } = setup();

    await expect(service.deliver(MESSAGE)).resolves.toBe('SENT');

    expect(emails.claimForSending).toHaveBeenCalledWith(REFERENCE, 7);
    expect(notify.sendEmail).toHaveBeenCalledWith(
      'template-s37',
      'applicant@example.invalid',
      { applicant_name: 'From Record' },
      REFERENCE,
    );
    expect(emails.markSent).toHaveBeenCalledWith(REFERENCE, 'notify-1');
  });

  it('claims first, then checks eligibility, then sends', async () => {
    const { emails, applications, notify, service } = setup();
    await service.deliver(MESSAGE);

    const claim = emails.claimForSending.mock.invocationCallOrder[0];
    const eligibility = applications.findSubmissionEligibility.mock.invocationCallOrder[0];
    const send = notify.sendEmail.mock.invocationCallOrder[0];
    expect(claim).toBeLessThan(eligibility);
    expect(eligibility).toBeLessThan(send);
  });

  it('uses the personalisation from the message when the record has none', async () => {
    const { emails, notify, service } = setup();
    emails.findByReference.mockResolvedValue(record({ personalisation: null }));

    await service.deliver(MESSAGE);

    expect(notify.sendEmail.mock.calls[0][2]).toEqual({ applicant_name: 'From Message' });
  });

  it('matches the email address without regard to case or surrounding spaces', async () => {
    const { emails, service } = setup();
    emails.findByReference.mockResolvedValue(record({ recipient_email: '  APPLICANT@example.INVALID ' }));
    await expect(service.deliver(MESSAGE)).resolves.toBe('SENT');
  });

  it('accepts a record without an entity id', async () => {
    const { emails, service } = setup();
    emails.findByReference.mockResolvedValue(record({ entity_id: null }));
    await expect(service.deliver(MESSAGE)).resolves.toBe('SENT');
  });
});

describe('EmailDeliveryService.deliver: duplicates and finished records', () => {
  it('does nothing when the email already has a Notify id', async () => {
    const { emails, notify, service } = setup();
    emails.findByReference.mockResolvedValue(record({ status: 'sending', notify_id: 'notify-earlier' }));

    await expect(service.deliver(MESSAGE)).resolves.toBe('ALREADY_SENT');
    expect(emails.claimForSending).not.toHaveBeenCalled();
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it('does nothing when the email is already a permanent failure', async () => {
    const { emails, notify, service } = setup();
    emails.findByReference.mockResolvedValue(record({ status: 'permanent-failure' }));

    await expect(service.deliver(MESSAGE)).resolves.toBe('ALREADY_FINAL');
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it('keeps a not-eligible email final on redelivery', async () => {
    const { emails, notify, service } = setup();
    emails.findByReference.mockResolvedValue(
      record({ status: 'permanent-failure', failure_code: 'NOT_ELIGIBLE', error_message: 'Application status is DRAFT' }),
    );

    await expect(service.deliver(MESSAGE)).resolves.toBe('ALREADY_FINAL');
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it('fails a redelivered Notify rejection again, so publishing it to the fatal queue is retried', async () => {
    const { emails, notify, service } = setup();
    emails.findByReference.mockResolvedValue(
      record({ status: 'permanent-failure', failure_code: 'PERM_FAIL', error_message: 'email_address Not a valid email address' }),
    );

    const error = await service.deliver(MESSAGE).catch((caught) => caught);

    expect(error).toBeInstanceOf(FatalEventError);
    expect(error.message).toBe('GOV.UK Notify rejected the email: email_address Not a valid email address');
    expect(emails.claimForSending).not.toHaveBeenCalled();
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it('still says the email was rejected when the stored error message is empty', async () => {
    const { emails, service } = setup();
    emails.findByReference.mockResolvedValue(
      record({ status: 'permanent-failure', failure_code: 'PERM_FAIL', error_message: '' }),
    );

    await expect(service.deliver(MESSAGE)).rejects.toThrow(
      'GOV.UK Notify rejected the email: no details were recorded',
    );
  });

  it('reports a mismatched message for a rejected email as a mismatch, not as the Notify rejection', async () => {
    const { emails, service } = setup();
    emails.findByReference.mockResolvedValue(
      record({ status: 'permanent-failure', failure_code: 'PERM_FAIL', template_id: 'other-template' }),
    );

    await expect(service.deliver(MESSAGE)).rejects.toThrow('does not match the email record: templateId');
    expect(emails.recordProblem).toHaveBeenCalledWith(REFERENCE, expect.any(String), 'MESSAGE_MISMATCH');
  });

  it('retries later when another invocation holds the claim, and checks or sends nothing now', async () => {
    const { emails, applications, notify, service } = setup();
    emails.claimForSending.mockResolvedValue(null);

    await expect(service.deliver(MESSAGE)).rejects.toBeInstanceOf(RetryableProcessingError);
    expect(applications.findSubmissionEligibility).not.toHaveBeenCalled();
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it('records the earlier send instead of sending again when a stale claim was already accepted by Notify', async () => {
    const { emails, notify, service } = setup();
    emails.claimForSending.mockResolvedValue({ previousStatus: 'sending', previousAttempts: 1 });
    notify.findEmailByReference.mockResolvedValue('notify-earlier');

    await expect(service.deliver(MESSAGE)).resolves.toBe('ALREADY_SENT');
    expect(notify.findEmailByReference).toHaveBeenCalledWith(REFERENCE);
    expect(emails.markSent).toHaveBeenCalledWith(REFERENCE, 'notify-earlier');
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it('sends when a stale claim never reached Notify', async () => {
    const { emails, notify, service } = setup();
    emails.claimForSending.mockResolvedValue({ previousStatus: 'sending', previousAttempts: 1 });

    await expect(service.deliver(MESSAGE)).resolves.toBe('SENT');
    expect(notify.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('retries later, without sending, when Notify cannot be checked for an earlier send', async () => {
    const { emails, notify, service } = setup();
    emails.claimForSending.mockResolvedValue({ previousStatus: 'sending', previousAttempts: 1 });
    notify.findEmailByReference.mockRejectedValue(new Error('timeout'));

    await expect(service.deliver(MESSAGE)).rejects.toBeInstanceOf(RetryableProcessingError);
    expect(notify.sendEmail).not.toHaveBeenCalled();
    expect(emails.releaseForRetry).toHaveBeenCalledWith(REFERENCE, 'server error', 'TEMP_FAIL');
  });

  it('checks Notify before resending a pending email that was tried before, so a timed-out send is not sent twice', async () => {
    const { emails, notify, service } = setup();
    emails.claimForSending.mockResolvedValue({ previousStatus: 'pending', previousAttempts: 1 });
    notify.findEmailByReference.mockResolvedValue('notify-after-timeout');

    await expect(service.deliver(MESSAGE)).resolves.toBe('ALREADY_SENT');
    expect(emails.markSent).toHaveBeenCalledWith(REFERENCE, 'notify-after-timeout');
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it('resends a pending email that was tried before when Notify has no record of it', async () => {
    const { emails, notify, service } = setup();
    emails.claimForSending.mockResolvedValue({ previousStatus: 'temporary-failure', previousAttempts: 2 });

    await expect(service.deliver(MESSAGE)).resolves.toBe('SENT');
    expect(notify.findEmailByReference).toHaveBeenCalledTimes(1);
    expect(notify.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('does not look Notify up for a fresh claim', async () => {
    const { notify, service } = setup();
    await service.deliver(MESSAGE);
    expect(notify.findEmailByReference).not.toHaveBeenCalled();
  });
});

describe('EmailDeliveryService.deliver: invalid or unknown records', () => {
  it('fails the message when there is no record for the reference, without sending', async () => {
    const { emails, notify, service } = setup();
    emails.findByReference.mockResolvedValue(null);

    await expect(service.deliver(MESSAGE)).rejects.toBeInstanceOf(FatalEventError);
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['template', { template_id: 'other-template' }, 'templateId'],
    ['recipient', { recipient_email: 'someone-else@example.invalid' }, 'emailAddress'],
    ['application', { entity_id: '11111111-2222-4333-8444-555555555555' }, 'entityId'],
  ])('fails the message when the %s does not match the record, without claiming or sending', async (_label, overrides, field) => {
    const { emails, notify, service } = setup();
    emails.findByReference.mockResolvedValue(record(overrides));

    const error = await service.deliver(MESSAGE).catch((caught) => caught);

    expect(error).toBeInstanceOf(FatalEventError);
    expect(error.message).toContain(field);
    expect(error.message).not.toContain('example.invalid');
    expect(emails.claimForSending).not.toHaveBeenCalled();
    expect(notify.sendEmail).not.toHaveBeenCalled();
    expect(emails.recordProblem).toHaveBeenCalledWith(REFERENCE, expect.stringContaining(field), 'MESSAGE_MISMATCH');
    expect(emails.markPermanentFailure).not.toHaveBeenCalled();
  });

  it('still fails the message when the mismatch cannot be recorded', async () => {
    const { emails, service } = setup();
    emails.findByReference.mockResolvedValue(record({ template_id: 'other-template' }));
    emails.recordProblem.mockRejectedValue(new Error('db down'));

    await expect(service.deliver(MESSAGE)).rejects.toBeInstanceOf(FatalEventError);
  });
});

describe('EmailDeliveryService.deliver: eligibility', () => {
  it.each([
    ['application not found', null, 'Application not found'],
    ['still in draft', { status: 'DRAFT', hasSuccessfulPayment: true, hasBankTransferPayment: false }, 'DRAFT'],
    ['withdrawn', { status: 'WITHDRAWN', hasSuccessfulPayment: true, hasBankTransferPayment: false }, 'WITHDRAWN'],
    ['no payment', { status: 'SUBMITTED', hasSuccessfulPayment: false, hasBankTransferPayment: false }, 'no successful card payment'],
  ])('marks the email as a permanent failure and sends nothing when the application is %s', async (_label, eligibility, reason) => {
    const { emails, applications, notify, service } = setup();
    applications.findSubmissionEligibility.mockResolvedValue(eligibility);

    await expect(service.deliver(MESSAGE)).resolves.toBe('NOT_ELIGIBLE');

    expect(emails.markPermanentFailure).toHaveBeenCalledWith(REFERENCE, expect.stringContaining(reason), 'NOT_ELIGIBLE');
    expect(emails.claimForSending).toHaveBeenCalledTimes(1);
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it('releases the claim and retries when the eligibility check fails', async () => {
    const { emails, applications, notify, service } = setup();
    applications.findSubmissionEligibility.mockRejectedValue(new Error('connection reset'));

    await expect(service.deliver(MESSAGE)).rejects.toBeInstanceOf(RetryableProcessingError);

    expect(emails.releaseForRetry).toHaveBeenCalledWith(REFERENCE, 'connection reset', 'TEMP_FAIL');
    expect(notify.sendEmail).not.toHaveBeenCalled();
  });

  it('records an earlier accepted send instead of marking it not eligible when the application has since changed', async () => {
    const { emails, applications, notify, service } = setup();
    emails.claimForSending.mockResolvedValue({ previousStatus: 'sending', previousAttempts: 1 });
    notify.findEmailByReference.mockResolvedValue('notify-earlier');
    applications.findSubmissionEligibility.mockResolvedValue({
      status: 'WITHDRAWN',
      hasSuccessfulPayment: true,
      hasBankTransferPayment: false,
    });

    await expect(service.deliver(MESSAGE)).resolves.toBe('ALREADY_SENT');

    expect(emails.markSent).toHaveBeenCalledWith(REFERENCE, 'notify-earlier');
    expect(emails.markPermanentFailure).not.toHaveBeenCalled();
    expect(applications.findSubmissionEligibility).not.toHaveBeenCalled();
  });

  it.each([
    ['submitted by card', { status: 'SUBMITTED', hasSuccessfulPayment: true, hasBankTransferPayment: false }],
    ['waiting for a bank transfer', { status: 'PROCESSING_PAYMENT', hasSuccessfulPayment: false, hasBankTransferPayment: true }],
    ['bank transfer already matched', { status: 'SUBMITTED', hasSuccessfulPayment: false, hasBankTransferPayment: true }],
    ['moved on to review', { status: 'UNDER_REVIEW', hasSuccessfulPayment: true, hasBankTransferPayment: false }],
  ])('sends when the application is %s', async (_label, eligibility) => {
    const { applications, service } = setup();
    applications.findSubmissionEligibility.mockResolvedValue(eligibility);
    await expect(service.deliver(MESSAGE)).resolves.toBe('SENT');
  });

  it('notEligibleReason returns null for an eligible application', () => {
    expect(notEligibleReason(ELIGIBLE_CARD)).toBeNull();
  });
});

describe('EmailDeliveryService.deliver: Notify failures', () => {
  it('marks a rejected email (HTTP 400) as a permanent failure and fails the message, so it is not retried', async () => {
    const { emails, notify, service } = setup();
    notify.sendEmail.mockRejectedValue(new Error('bad request'));
    notify.classifyNotifyError.mockReturnValue({ kind: 'PERMANENT', statusCode: 400, message: 'email_address Not a valid email address' });

    const error = await service.deliver(MESSAGE).catch((caught) => caught);

    expect(error).toBeInstanceOf(FatalEventError);
    expect(emails.markPermanentFailure).toHaveBeenCalledWith(REFERENCE, 'email_address Not a valid email address', 'PERM_FAIL');
    expect(emails.releaseForRetry).not.toHaveBeenCalled();
    expect(emails.markSent).not.toHaveBeenCalled();
  });

  it.each([
    [500, 'server error'],
    [503, 'unavailable'],
    [429, 'rate limited'],
    [403, 'auth error'],
    [null, 'timeout of 10000ms exceeded'],
  ])('puts the email back to pending and retries later when Notify answers %p', async (statusCode, message) => {
    const { emails, notify, service } = setup();
    notify.sendEmail.mockRejectedValue(new Error(message));
    notify.classifyNotifyError.mockReturnValue({ kind: 'RETRYABLE', statusCode, message });

    await expect(service.deliver(MESSAGE)).rejects.toBeInstanceOf(RetryableProcessingError);

    expect(emails.releaseForRetry).toHaveBeenCalledWith(REFERENCE, message, 'TEMP_FAIL');
    expect(emails.markPermanentFailure).not.toHaveBeenCalled();
    expect(emails.markSent).not.toHaveBeenCalled();
  });

  it('still retries later when the record cannot be put back to pending', async () => {
    const { emails, notify, service } = setup();
    notify.sendEmail.mockRejectedValue(new Error('server error'));
    emails.releaseForRetry.mockRejectedValue(new Error('db down'));

    await expect(service.deliver(MESSAGE)).rejects.toBeInstanceOf(RetryableProcessingError);
  });

  it('retries, without sending again now, when the email was sent but the record could not be updated', async () => {
    const { emails, notify, service } = setup();
    emails.markSent.mockRejectedValue(new Error('db down'));

    const error = await service.deliver(MESSAGE).catch((caught) => caught);

    expect(error).toBeInstanceOf(RetryableProcessingError);
    expect(error.message).toContain('reconciled on retry');
    expect(notify.sendEmail).toHaveBeenCalledTimes(1);
    expect(emails.releaseForRetry).not.toHaveBeenCalled();
  });

  it('lets a database error while reading the record propagate, so the message is retried', async () => {
    const { emails, service } = setup();
    emails.findByReference.mockRejectedValue(new Error('connection refused'));
    await expect(service.deliver(MESSAGE)).rejects.toThrow('connection refused');
  });
});
