export interface Env {
  DB: D1Database;
  VAULT_DO: DurableObjectNamespace;
  ROOM_DO: DurableObjectNamespace;
  PUSH_DO: DurableObjectNamespace;
  PUBLIC_URL?: string;
  APP_URL?: string;
  SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_AUTH_URL?: string;
  GOOGLE_TOKEN_URL?: string;
  POLAR_TOKEN?: string;
  POLAR_YEAR?: string;
  POLAR_MONTH?: string;
  POLAR_URL?: string;
  TRIAL_DAYS?: string;
  FREE_ACCOUNTS?: string;
  ACCOUNTS_MAX?: string;
  PUSH_KEY?: string;
  PUSH_CONTACT?: string;
  TRUST_PROXY?: string;
  MIGRATION_SECRET?: string;
  /** Test-only override for push service host allowlist (comma-separated hostnames). */
  PUSH_ALLOW_HOSTS?: string;
}

export interface AccountRow {
  id: string;
  identity: string;
  email: string;
  created_at: number;
}

export interface SessionRow {
  token_hash: string;
  account_id: string;
  seen_at: number;
}

export interface PlanRow {
  account_id: string;
  trial: number;
  paid: number;
  renews: number;
  due: number;
  customer: number;
  asked: number;
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const fail = (status: number, message: string): HttpError => new HttpError(status, message);

export const DAY = 864e5;
export const MIN = 60e3;
export const HOUR = 36e5;
export const ROOM_IDLE = 30 * DAY;
export const SESSION_IDLE = 90 * DAY;
export const SESSION_KNOWN = 60e3;
export const ROOM_MAX = 4e5;
export const VAULT_MAX = 4e6;
