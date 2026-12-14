import { SendMessageCommand } from '@aws-sdk/client-sqs';
import type { NotifyEmailMessage } from '../types';
import { getSqsClient } from './sqs.repository';

export async function publishNotifyEmail(queueUrl: string, message: NotifyEmailMessage): Promise<void> {
  await getSqsClient().send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(message) }));
}
