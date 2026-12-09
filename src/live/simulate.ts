/**
 * Scripted call simulator — drives the live hub exactly like the real bridge
 * does, with no phone call or OpenAI usage. Handy for rehearsing the dashboard
 * for a recording and for UI development.
 *
 * Writes canned observations/summaries into the in-memory store at the end, so
 * the right-hand profile panel updates the same way it does after a real call.
 */
import { config } from '../config.js';
import { getProfile, normalizePhone, updateObservationsSummaries } from '../store.js';
import { live } from './hub.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stream text into the hub word-by-word, like transcript deltas. */
async function speak(role: 'caller' | 'agent', text: string, wordMs = 90): Promise<void> {
  for (const word of text.split(' ')) {
    live.appendDelta(role, word + ' ');
    await sleep(wordMs);
  }
}

async function tool(name: string, doneText: string, ms: number): Promise<void> {
  const id = live.toolStart(name);
  await sleep(ms);
  live.toolDone(id, doneText);
}

let running = false;

export async function simulateCall(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const phone = normalizePhone(config.customerPhone);
    const p = getProfile(phone);
    const first = p?.firstName ?? 'there';

    live.reset();
    live.beginCall('CA_SIMULATED', phone);
    await sleep(600);

    await speak('agent', `Hi ${first}, this is Baggy, the baggage-claim assistant here at SB Airlines. How can I help you today?`);
    await sleep(900);
    await speak('caller', "Hi, I just landed and I can't find my bags anywhere.");
    await sleep(500);
    await speak('agent', "I'm so sorry about the inconvenience, John. Let me pull up your details.");
    await tool('lookup_profile', `profile retrieved for ${phone}`, 1200);
    await speak('agent', `I can see you flew ${p?.flightNumber ?? 'SB 482'} on ${p?.flightDate ?? ''} from ${p?.flightOrigin ?? ''} to ${p?.flightDestination ?? ''}, with bag tags ${p?.bagTag1 ?? ''} and ${p?.bagTag2 ?? ''}. Is that right?`);
    await sleep(700);
    await speak('caller', "Yes, that's correct.");
    await sleep(400);
    await speak('agent', 'Thanks. Give me a moment while I check on those bags.');
    await tool('check_bag_status', 'both bags delayed (missed transfer), safe at the transit location', 2500);
    await speak('agent', 'Good news — both bags were delayed by a missed transfer and they are safe at the transit location. Would you like me to arrange delivery to you?');
    await sleep(700);
    await speak('caller', 'Yes please, that would be great.');
    await speak('agent', `Are you staying at ${p?.destinationHotel ?? 'your hotel'}, ${p?.destinationAddress ?? ''}?`);
    await sleep(600);
    await speak('caller', "That's right.");
    await speak('agent', 'Perfect, arranging that now.');
    await tool('arrange_delivery', `delivery arranged to ${p?.destinationHotel ?? 'hotel'}`, 1600);
    await speak('agent', 'All done — delivery of both bags has been arranged to your hotel. Is there anything else I can help with?');
    await sleep(600);
    await speak('caller', "No, that's everything. Thank you!");
    await speak('agent', 'You are very welcome, John. Have a wonderful stay with us. Goodbye!');
    await sleep(1200);

    // Hang up -> summary generation -> profile update (the money shot).
    live.endCall('CA_SIMULATED');
    live.summaryGenerating();
    await sleep(3500);
    updateObservationsSummaries(
      phone,
      [
        'Customer landed and could not locate two checked bags.',
        'Both bags (SB482-001, SB482-002) delayed by a missed transfer; safe at transit.',
        'Customer confirmed stay at their destination hotel.',
        'Customer was cooperative and satisfied with the outcome.',
      ].join('\n'),
      `${first} called about two missing bags on ${p?.flightNumber ?? 'his flight'}. Baggy confirmed the flight and bag tags, located both bags at the transit location after a missed transfer, and arranged delivery to ${p?.destinationHotel ?? 'the hotel'}. No further help was needed.`,
    );
    live.summaryDone();
  } finally {
    running = false;
  }
}
