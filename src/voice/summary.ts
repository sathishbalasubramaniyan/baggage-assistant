/**
 * End-of-call: turn the accumulated transcript into observations + summaries
 * (via the Responses API) and write them back to the in-memory store, keyed by
 * the caller's phone number. This is what gives the later WhatsApp conversation
 * its cross-channel continuity.
 */
import { generateObservationsAndSummaries } from '../openai.js';
import { updateObservationsSummaries, normalizePhone } from '../store.js';

export async function summarizeAndStore(phone: string, transcript: string): Promise<void> {
  const key = normalizePhone(phone);
  if (!key) {
    console.warn('[summary] no phone for this call — skipping observation/summary write.');
    return;
  }
  if (!transcript.trim()) {
    console.warn('[summary] empty transcript — skipping.');
    return;
  }
  const { observations, summaries } = await generateObservationsAndSummaries(transcript);
  updateObservationsSummaries(key, observations, summaries);
  console.log(`[summary] wrote observations/summaries for ${key}`);
  console.log('  observations:', observations);
  console.log('  summaries:', summaries);
}
