/**
 * Shared Twilio REST client, authenticated with an API Key (SID + Secret)
 * scoped to the account. Used by the WhatsApp location send and the setup/detach
 * scripts.
 */
import twilio from 'twilio';
import { config } from './config.js';

let client: ReturnType<typeof twilio> | null = null;

export function twilioClient(): ReturnType<typeof twilio> {
  if (client) return client;
  if (config.twilioApiKey && config.twilioApiSecret && config.twilioAccountSid) {
    client = twilio(config.twilioApiKey, config.twilioApiSecret, { accountSid: config.twilioAccountSid });
  } else if (config.twilioAccountSid && config.twilioAuthToken) {
    client = twilio(config.twilioAccountSid, config.twilioAuthToken);
  } else {
    throw new Error('Twilio credentials are not configured (need API Key+Secret+AccountSid, or AccountSid+AuthToken).');
  }
  return client;
}

/**
 * Minimal authenticated REST helper for Twilio endpoints the installed helper
 * SDK (v5) does not expose — i.e. Conversation Orchestrator ControlPlane
 * configurations and the Memory Store ControlPlane. Uses API Key basic auth
 * (falls back to Account SID + Auth Token).
 */
export interface TwilioRestResult {
  status: number;
  json: any;
  location: string | null;
}

export async function twilioRest(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  body?: unknown,
): Promise<TwilioRestResult> {
  const user = config.twilioApiKey || config.twilioAccountSid;
  const pass = config.twilioApiSecret || config.twilioAuthToken;
  const auth = Buffer.from(`${user}:${pass}`).toString('base64');
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  if (!res.ok) throw new Error(`Twilio REST ${method} ${url} -> ${res.status}: ${text}`);
  return { status: res.status, json, location: res.headers.get('Location') };
}

// Base URLs for the ControlPlane endpoints.
export const MEMORY_STORES_URL = 'https://memory.twilio.com/v1/ControlPlane/Stores';
export const CO_CONFIGURATIONS_URL = 'https://conversations.twilio.com/v2/ControlPlane/Configurations';
