/**
 * In-memory customer profile store, keyed by the customer's E.164 phone number.
 *
 * - Pre-seeded on server boot (seed()).
 * - `observations` and `summaries` start empty; the voice call fills them in at
 *   the end, and the WhatsApp agent reads them back for cross-channel continuity.
 * - resetObservations() clears them between demo runs.
 *
 * This is deliberately NOT Twilio Conversation Memory — the whole point of the
 * demo is to show cross-channel continuity carried by our own store.
 */
import { config } from './config.js';

export interface Profile {
  firstName: string;
  flightNumber: string;
  flightDate: string;
  flightOrigin: string;
  flightDestination: string;
  bagTag1: string;
  bagTag2: string;
  destinationHotel: string;
  destinationAddress: string;
  observations: string;
  summaries: string;
}

const store = new Map<string, Profile>();

/** Normalize a phone identifier to bare E.164 (strips a leading `whatsapp:`). */
export function normalizePhone(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw.trim().replace(/^whatsapp:/i, '');
}

export function getProfile(phone: string): Profile | undefined {
  return store.get(normalizePhone(phone));
}

export function setProfile(phone: string, profile: Profile): void {
  store.set(normalizePhone(phone), profile);
}

export function updateObservationsSummaries(
  phone: string,
  observations: string,
  summaries: string,
): void {
  const p = store.get(normalizePhone(phone));
  if (!p) return;
  p.observations = observations;
  p.summaries = summaries;
}

/** Clear observations/summaries for all profiles (between demo runs). */
export function resetObservations(): void {
  for (const p of store.values()) {
    p.observations = '';
    p.summaries = '';
  }
}

/**
 * Seed the store. Keys John's profile under CUSTOMER_PHONE (your personal phone).
 * Called on every server start, so the store is always fresh.
 */
export function seed(): void {
  store.clear();

  const johnPhone = normalizePhone(config.customerPhone);
  if (!johnPhone) {
    console.warn(
      '[store] CUSTOMER_PHONE is not set — John\'s profile was NOT seeded. ' +
        'Set CUSTOMER_PHONE in .env to your personal number (E.164).',
    );
    return;
  }

  setProfile(johnPhone, {
    firstName: 'John',
    flightNumber: 'SB 482',
    flightDate: '5 December 2026',
    flightOrigin: 'Sydney (SYD)',
    flightDestination: 'San Francisco (SFO)',
    bagTag1: 'SB482-001',
    bagTag2: 'SB482-002',
    destinationHotel: 'Fairmont San Francisco',
    destinationAddress: '9 Mason Street, San Francisco, California 94108, USA',
    observations: '',
    summaries: '',
  });

  console.log(`[store] Seeded profile for John under ${johnPhone}.`);
}

export function dumpProfile(phone: string): void {
  console.log('[store] profile', normalizePhone(phone), store.get(normalizePhone(phone)));
}
