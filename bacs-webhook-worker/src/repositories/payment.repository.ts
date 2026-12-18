import { Pool, PoolClient } from 'pg';
import { createLogger } from '../util/logger';
import { envConfig } from '../config/env.config';
import { LOG_MESSAGES, LOG_CHILD_DOMAIN, LOG_EVENTS } from '../constants/log.constants';
import { DatabaseError, WebhookNotFoundError } from '../errors/worker.errors';
import { paymentQueries } from '../queries/payment.queries';

const log = createLogger('payment.repository.ts', LOG_CHILD_DOMAIN.PAYMENT_REPOSITORY);

const METHOD = {
  CONNECT: 'connect',
  DISCONNECT: 'disconnect',
  UPDATE_PAYMENT_STATUS: 'updatePaymentStatus',
  GET_PAYMENT_STATUS: 'getPaymentStatus',
  MARK_WEBHOOK_PROCESSED: 'markWebhookProcessed',
  MARK_WEBHOOK_FAILED: 'markWebhookFailed',
  FIND_APPLICATION_BY_INVOICE_NUMBER: 'findApplicationByInvoiceNumber',
  FIND_APPLICATION_DETAILS_BY_APPLICATION_ID: 'findApplicationDetailsByApplicationId',
} as const;

export interface InvoiceApplicationLookup {
  applicationId: string;
  invoiceNumber: string;
  paymentMethod: string | null;
  amountPence: number | null;
}

export interface ApplicationDetailsLookup {
  desnzReference: string | null;
  formType: string | null;
}

export interface PaymentRowLookup {
  id: number;
  applicationId: string;
  status: string;
}

let pool: Pool | null = null;
export function getPool(): Pool {
  if (!pool) {
    const config = envConfig.get();
    pool = new Pool({
      host: config.dbHost,
      port: config.dbPort,
      user: config.dbUser,
      password: config.dbPassword,
      database: config.dbName,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
      ssl: config.dbSsl ? { rejectUnauthorized: false } : false,
    });
  }
  return pool;
}

export const paymentRepository = {
  connect: async (): Promise<void> => {
    log.start(METHOD.CONNECT);
    try {
      const p = getPool();
      await p.query('SELECT 1');
      log.info(METHOD.CONNECT, LOG_MESSAGES.DB_CONNECTED);
      log.end(METHOD.CONNECT);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(METHOD.CONNECT, LOG_MESSAGES.DB_CONNECT_ERROR, { error: message });
      throw new DatabaseError(`Failed to connect to database: ${message}`);
    }
  },

  disconnect: async (): Promise<void> => {
    log.start(METHOD.DISCONNECT);
    try {
      if (pool) {
        await pool.end();
        pool = null;
      }
      log.end(METHOD.DISCONNECT);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(METHOD.DISCONNECT, LOG_MESSAGES.DB_QUERY_ERROR, { error: message });
    }
  },

  updatePaymentStatus: async (applicationId: string, status: string): Promise<PaymentRowLookup | null> => {
    log.start(METHOD.UPDATE_PAYMENT_STATUS, { applicationId, status });
    let client: PoolClient | null = null;
    try {
      client = await getPool().connect();
      const result = await client.query(paymentQueries.UPDATE_PAYMENT_STATUS_BY_APPLICATION_ID, [applicationId, status]);
      if (result.rows.length === 0) {
        log.end(METHOD.UPDATE_PAYMENT_STATUS, { applicationId, updated: false });
        return null;
      }

      const row = result.rows[0];
      const updated: PaymentRowLookup = {
        id: Number(row.id),
        applicationId: row.application_id,
        status: row.status,
      };
      log.info(METHOD.UPDATE_PAYMENT_STATUS, LOG_MESSAGES.PAYMENT_RECORDED, {
        paymentId: updated.id,
        applicationId: updated.applicationId,
        status: updated.status,
      }, LOG_EVENTS.PAYMENT_RECORDED);
      log.end(METHOD.UPDATE_PAYMENT_STATUS, { applicationId, paymentId: updated.id });
      return updated;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(METHOD.UPDATE_PAYMENT_STATUS, LOG_MESSAGES.DB_QUERY_ERROR, { error: message, applicationId });
      throw new DatabaseError(`Failed to update payment status: ${message}`);
    } finally {
      if (client) {
        client.release();
      }
    }
  },

  findApplicationByInvoiceNumber: async (invoiceNumber: string): Promise<InvoiceApplicationLookup | null> => {
    log.start(METHOD.FIND_APPLICATION_BY_INVOICE_NUMBER, { invoiceNumber });
    let client: PoolClient | null = null;
    try {
      client = await getPool().connect();
      const result = await client.query(paymentQueries.FIND_APPLICATION_BY_INVOICE_NUMBER, [invoiceNumber]);

      if (result.rows.length === 0) {
        log.end(METHOD.FIND_APPLICATION_BY_INVOICE_NUMBER, { invoiceNumber, applicationId: null });
        return null;
      }

      const row = result.rows[0];
      const lookup: InvoiceApplicationLookup = {
        applicationId: row.application_id,
        invoiceNumber: row.invoice_number,
        paymentMethod: row.payment_method ?? null,
        amountPence: row.amount_pence === null || row.amount_pence === undefined ? null : Number(row.amount_pence),
      };
      log.end(METHOD.FIND_APPLICATION_BY_INVOICE_NUMBER, { invoiceNumber, applicationId: lookup.applicationId });

      return lookup;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(METHOD.FIND_APPLICATION_BY_INVOICE_NUMBER, LOG_MESSAGES.DB_QUERY_ERROR, { error: message, invoiceNumber });
      throw new DatabaseError(`Failed to find application by invoice number: ${message}`);
    } finally {
      if (client) {
        client.release();
      }
    }
  },

  findApplicationDetailsByApplicationId: async (applicationId: string): Promise<ApplicationDetailsLookup> => {
    log.start(METHOD.FIND_APPLICATION_DETAILS_BY_APPLICATION_ID, { applicationId });
    let client: PoolClient | null = null;
    try {
      client = await getPool().connect();
      const result = await client.query(paymentQueries.FIND_APPLICATION_DETAILS_BY_APPLICATION_ID, [applicationId]);

      const details: ApplicationDetailsLookup = {
        desnzReference: result.rows.length > 0 ? result.rows[0].desnz_ref : null,
        formType: result.rows.length > 0 ? result.rows[0].type : null,
      };
      log.end(METHOD.FIND_APPLICATION_DETAILS_BY_APPLICATION_ID, { applicationId, ...details });

      return details;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(METHOD.FIND_APPLICATION_DETAILS_BY_APPLICATION_ID, LOG_MESSAGES.DB_QUERY_ERROR, { error: message, applicationId });
      throw new DatabaseError(`Failed to find application details by application id: ${message}`);
    } finally {
      if (client) {
        client.release();
      }
    }
  },

  getPaymentStatus: async (applicationId: string): Promise<string | null> => {
    log.start(METHOD.GET_PAYMENT_STATUS, { applicationId });
    let client: PoolClient | null = null;
    try {
      client = await getPool().connect();
      const result = await client.query(paymentQueries.GET_PAYMENT_STATUS, [applicationId]);

      const status = result.rows.length > 0 ? result.rows[0].status : null;
      log.end(METHOD.GET_PAYMENT_STATUS, { applicationId, status });

      return status;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(METHOD.GET_PAYMENT_STATUS, LOG_MESSAGES.DB_QUERY_ERROR, { error: message, applicationId });
      throw new DatabaseError(`Failed to get payment status: ${message}`);
    } finally {
      if (client) {
        client.release();
      }
    }
  },

  markWebhookProcessed: async (webhookId: string, processedBy: string): Promise<void> => {
    log.start(METHOD.MARK_WEBHOOK_PROCESSED, { webhookId, processedBy });
    let client: PoolClient | null = null;
    try {
      client = await getPool().connect();
      const result = await client.query(paymentQueries.MARK_WEBHOOK_PROCESSED, [webhookId, processedBy]);

      if (result.rowCount === 0) {
        const existing = await client.query(paymentQueries.FIND_WEBHOOK_BY_ID, [webhookId]);

        if (existing.rows.length === 0) {
          log.error(METHOD.MARK_WEBHOOK_PROCESSED, LOG_MESSAGES.WEBHOOK_NOT_FOUND, { webhookId }, LOG_EVENTS.WEBHOOK_NOT_FOUND);
          throw new WebhookNotFoundError(`No payment_webhooks row found for webhookId ${webhookId}`);
        }

        log.warn(METHOD.MARK_WEBHOOK_PROCESSED, LOG_MESSAGES.WEBHOOK_ALREADY_PROCESSED, {
          webhookId,
          currentStatus: existing.rows[0].status,
        });
      } else {
        log.info(METHOD.MARK_WEBHOOK_PROCESSED, LOG_MESSAGES.WEBHOOK_MARKED_PROCESSED, {
          webhookId,
          status: 'PROCESSED',
          rowsUpdated: result.rowCount,
        }, LOG_EVENTS.WEBHOOK_PROCESSED);
      }

      log.end(METHOD.MARK_WEBHOOK_PROCESSED, { webhookId, rowsUpdated: result.rowCount });
    } catch (error) {
      if (error instanceof WebhookNotFoundError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      log.error(METHOD.MARK_WEBHOOK_PROCESSED, LOG_MESSAGES.DB_QUERY_ERROR, { error: message, webhookId });
      throw new DatabaseError(`Failed to mark webhook as processed: ${message}`);
    } finally {
      if (client) {
        client.release();
      }
    }
  },

  markWebhookFailed: async (webhookId: string, updatedBy: string, reason: string): Promise<number> => {
    log.start(METHOD.MARK_WEBHOOK_FAILED, { webhookId, updatedBy, reason });
    let client: PoolClient | null = null;
    try {
      client = await getPool().connect();
      const result = await client.query(paymentQueries.MARK_WEBHOOK_FAILED, [webhookId, updatedBy]);
      const rowsUpdated = result.rowCount ?? 0;
      log.info(METHOD.MARK_WEBHOOK_FAILED, LOG_MESSAGES.WEBHOOK_MARKED_FAILED, {
        webhookId,
        status: 'FAILED',
        reason,
        rowsUpdated,
      }, LOG_EVENTS.WEBHOOK_REJECTED);
      log.end(METHOD.MARK_WEBHOOK_FAILED, { webhookId, rowsUpdated });
      return rowsUpdated;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(METHOD.MARK_WEBHOOK_FAILED, LOG_MESSAGES.DB_QUERY_ERROR, { error: message, webhookId });
      throw new DatabaseError(`Failed to mark webhook as FAILED: ${message}`);
    } finally {
      if (client) {
        client.release();
      }
    }
  },
};
