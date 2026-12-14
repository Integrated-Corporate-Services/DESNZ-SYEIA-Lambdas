import type { PoolClient } from 'pg';
import { ADDITIONAL_PAYMENT_EVENT_TYPE } from '../constants/withdrawal.constants';
import { EventError } from '../errors';
import { handleAdditionalPaymentRequest } from '../handlers/additional-payment-request.handler';
import {
  handleAdditionalPaymentWithdrawn,
  resumeAdditionalPaymentWithdrawn,
} from '../handlers/additional-payment-withdrawn.handler';
import type { OutboundEmail } from '../services/withdrawal-email.service';
import type { ParsedEvent } from '../types';

export async function routeEvent(client: PoolClient, event: ParsedEvent): Promise<OutboundEmail[]> {
  switch (event.eventType) {
    case ADDITIONAL_PAYMENT_EVENT_TYPE.REQUEST:
      await handleAdditionalPaymentRequest(client, event);
      return [];
    case ADDITIONAL_PAYMENT_EVENT_TYPE.WITHDRAWN:
      return handleAdditionalPaymentWithdrawn(client, event);
    default:
      throw new EventError('Unsupported routed event type', 'UNSUPPORTED_EVENT_TYPE', false);
  }
}

export async function resumePendingEmails(client: PoolClient, event: ParsedEvent): Promise<OutboundEmail[]> {
  return event.eventType === ADDITIONAL_PAYMENT_EVENT_TYPE.WITHDRAWN ? resumeAdditionalPaymentWithdrawn(client, event) : [];
}
