import type { PoolClient } from 'pg';
import { EventError } from '../errors';
import { handleFurtherInformationRequest } from '../handlers/further-information-request.handler';
import { handleCpoObjectionRecorded } from '../handlers/cpo-objection-recorded.handler';
import { handleCpoObjectionWithdrawalRecorded } from '../handlers/cpo-objection-withdrawal-recorded.handler';
import type { ParsedEvent } from '../types';

export async function routeEvent(client: PoolClient, event: ParsedEvent): Promise<void> {
  switch (event.eventType) {
    case 'FURTHER_INFORMATION_REQUEST':
      await handleFurtherInformationRequest(client, event);
      return;
    case 'CPO_OBJECTION_RECORDED':
      await handleCpoObjectionRecorded(client, event);
      return;
    case 'CPO_OBJECTION_WITHDRAWAL_RECORDED':
      await handleCpoObjectionWithdrawalRecorded(client, event);
      return;
    default: {
      throw new EventError('Unsupported routed event type', 'UNSUPPORTED_EVENT_TYPE', false);
    }
  }
}