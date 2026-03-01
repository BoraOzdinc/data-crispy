import { BigQuery } from "@google-cloud/bigquery";
import { env } from "~/env";

interface GoogleCredentials {
    type: string;
    project_id: string;
    private_key_id: string;
    private_key: string;
    client_email: string;
    client_id: string;
    auth_uri: string;
    token_uri: string;
    auth_provider_x509_cert_url: string;
    client_x509_cert_url: string;
    universe_domain: string;
}

const credentials = env.GOOGLE_CREDENTIALS
    ? JSON.parse(Buffer.from(env.GOOGLE_CREDENTIALS, "base64").toString()) as GoogleCredentials
    : undefined;

export const projectId = env.GOOGLE_CLOUD_PROJECT_ID;

/**
 * Cached BigQuery client — same pattern as src/server/db/index.ts for Postgres.
 * Avoids creating a new client on every request/HMR reload.
 */
const globalForBQ = globalThis as unknown as { bq: BigQuery | undefined };

export const bigquery = globalForBQ.bq ?? new BigQuery({ projectId, credentials });

if (env.NODE_ENV !== "production") globalForBQ.bq = bigquery;
