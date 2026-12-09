import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DELIVERY_DEFAULTS, DELIVERY_ENV } from '../constants';
import { AWS_CONFIG } from './env.config';

let ssmClient: SSMClient | null = null;
let cachedApiKey: { value: string; fetchedAt: number } | null = null;

function getSsmClient(): SSMClient {
  ssmClient ??= new SSMClient({ region: AWS_CONFIG.region, endpoint: AWS_CONFIG.endpoint });
  return ssmClient;
}

export async function getNotifyApiKey(now: number = Date.now()): Promise<string> {
  const direct = process.env[DELIVERY_ENV.NOTIFY_API_KEY]?.trim();
  if (direct) return direct;

  if (cachedApiKey && now - cachedApiKey.fetchedAt < DELIVERY_DEFAULTS.NOTIFY_API_KEY_CACHE_MS) {
    return cachedApiKey.value;
  }

  const parameterName = process.env[DELIVERY_ENV.NOTIFY_API_KEY_PARAMETER]?.trim();
  if (!parameterName) {
    throw new Error('Notify API key is not configured');
  }

  const result = await getSsmClient().send(
    new GetParameterCommand({ Name: parameterName, WithDecryption: true }),
  );
  const value = result.Parameter?.Value?.trim();
  if (!value) {
    throw new Error(`SSM parameter ${parameterName} has no value`);
  }
  cachedApiKey = { value, fetchedAt: now };
  return value;
}

export function clearNotifyApiKeyCache(): void {
  cachedApiKey = null;
}
