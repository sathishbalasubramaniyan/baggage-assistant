/**
 * Voice-leg "pretend" backend actions, shared by the live bridge and the
 * reliability probe so both always exercise exactly the same behavior.
 * Each returns the tool output for the model plus a short label for the dashboard.
 */
import type { Profile } from '../store.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runVoiceTool(
  name: string,
  profile: Profile | undefined,
): Promise<{ output: unknown; label: string }> {
  switch (name) {
    case 'check_bag_status': {
      await sleep(2500); // feel like a real lookup
      return {
        output: {
          bags: profile ? [{ tag: profile.bagTag1 }, { tag: profile.bagTag2 }] : [],
          status: 'delayed_missed_transfer',
          location: 'safe at the transit location',
          note: 'Both bags were delayed due to a missed transfer and are secure at the transit location.',
        },
        label: 'both bags delayed (missed transfer), safe at the transit location',
      };
    }
    case 'arrange_delivery': {
      await sleep(1500);
      return {
        output: {
          arranged: true,
          hotel: profile?.destinationHotel ?? '',
          address: profile?.destinationAddress ?? '',
          eta: 'within a few hours',
          note: `Delivery of both bags to ${profile?.destinationHotel ?? 'the hotel'} has been successfully arranged.`,
        },
        label: `delivery arranged to ${profile?.destinationHotel ?? 'hotel'}`,
      };
    }
    default:
      return { output: { error: `unknown tool ${name}` }, label: `unknown tool ${name}` };
  }
}
