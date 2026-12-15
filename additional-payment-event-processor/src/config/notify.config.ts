export interface WithdrawalEmailConfig {
  queueUrl: string;
  templateId: string;
  frontendUrl: string;
}

export function getWithdrawalEmailConfig(): WithdrawalEmailConfig | null {
  const queueUrl = process.env.NOTIFY_DELIVERY_QUEUE_URL?.trim();
  const templateId = process.env.ADDITIONAL_PAYMENT_WITHDRAWN_TEMPLATE_ID?.trim();
  const frontendUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, '');
  if (!queueUrl || !templateId || !frontendUrl) return null;
  return { queueUrl, templateId, frontendUrl };
}

export function getNotifyDeliveryQueueUrl(): string | null {
  return process.env.NOTIFY_DELIVERY_QUEUE_URL?.trim() || null;
}
