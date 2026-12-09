/**
 * WhatsApp-leg tools for the Responses-API agent.
 *   - lookup_profile: re-read the customer's profile from the in-memory store.
 *   - check_delivery_status: a (slow) fake lookup that reports the driver is en route.
 *   - send_driver_location: sends the driver's phone number (text) and a
 *     twilio/location message to the customer's WhatsApp, via a DIRECT Twilio
 *     Messages/Content API call (TAC's sendResponse is text-only).
 *
 * Handlers are produced per-conversation, bound to the customer's phone number.
 */
import type { ToolDef, ToolHandler } from '../openai.js';
import { getProfile, type Profile } from '../store.js';
import { config } from '../config.js';
import { twilioClient } from '../twilio.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sent to the customer right before the (fake) driver lookup, so they see progress. */
export const DELIVERY_LOOKUP_NOTICE = 'Let me look up where your delivery driver is...';
const DELIVERY_LOOKUP_PAUSE_MS = 2000;

function profileToolView(p: Profile) {
  return {
    firstName: p.firstName,
    flightNumber: p.flightNumber,
    flightDate: p.flightDate,
    flightOrigin: p.flightOrigin,
    flightDestination: p.flightDestination,
    bagTag1: p.bagTag1,
    bagTag2: p.bagTag2,
    destinationHotel: p.destinationHotel,
    destinationAddress: p.destinationAddress,
    observations: p.observations,
    summaries: p.summaries,
  };
}

export const WHATSAPP_TOOLS: ToolDef[] = [
  {
    type: 'function',
    name: 'lookup_profile',
    description: "Look up the customer's airline profile (flight, bags, hotel) by phone number.",
    parameters: {
      type: 'object',
      properties: { phone: { type: 'string', description: "The customer's phone number in E.164 format" } },
      required: ['phone'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'check_delivery_status',
    description: "Check the current delivery status of the customer's delayed bags.",
    parameters: {
      type: 'object',
      properties: { phone: { type: 'string', description: "The customer's phone number in E.164 format" } },
      required: ['phone'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'send_driver_location',
    description: "Send the delivery driver's phone number and live location to the customer's WhatsApp.",
    parameters: {
      type: 'object',
      properties: { phone: { type: 'string', description: "The customer's phone number in E.164 format" } },
      required: ['phone'],
      additionalProperties: false,
    },
  },
];

export function makeWhatsAppHandlers(
  customerPhone: string,
  /** Sends an interim WhatsApp text to the customer while a tool is still running. */
  onProgress?: (text: string) => Promise<void>,
): Record<string, ToolHandler> {
  const profile = getProfile(customerPhone);

  return {
    lookup_profile: () => (profile ? profileToolView(profile) : { error: 'No profile found.' }),

    check_delivery_status: async () => {
      // Tell the customer we're on it, THEN pause like a real lookup. A failed
      // interim send must never break the lookup itself.
      try {
        await onProgress?.(DELIVERY_LOOKUP_NOTICE);
      } catch (err) {
        console.warn('[whatsapp] interim message failed:', err);
      }
      await sleep(DELIVERY_LOOKUP_PAUSE_MS);
      return {
        status: 'out_for_delivery',
        driver_tracked: true,
        message: 'The delivery driver has been tracked and is on the way to deliver both bags.',
      };
    },

    send_driver_location: async () => {
      const to = `whatsapp:${customerPhone.replace(/^whatsapp:/i, '')}`;
      const from = config.twilioWhatsappNumber;
      if (!from) return { error: 'TWILIO_WHATSAPP_NUMBER not configured.' };

      const client = twilioClient();
      const results: Record<string, unknown> = { driverPhone: config.driver.phone };

      // 1) Driver phone number as a text message.
      const textMsg = await client.messages.create({
        from,
        to,
        body: `Your delivery driver is on the way. You can reach them on ${config.driver.phone}. I've also shared their live location with you.`,
      });
      results.textSid = textMsg.sid;

      // 2) Location — prefer the twilio/location Content template; fall back to a
      //    WhatsApp PersistentAction geo pin if no ContentSid is configured yet.
      if (config.driverLocationContentSid) {
        const locMsg = await client.messages.create({ from, to, contentSid: config.driverLocationContentSid });
        results.locationSid = locMsg.sid;
        results.method = 'content_template';
      } else {
        const locMsg = await client.messages.create({
          from,
          to,
          body: config.driver.label,
          persistentAction: [`geo:${config.driver.lat},${config.driver.lng}|${config.driver.label}`],
        });
        results.locationSid = locMsg.sid;
        results.method = 'persistent_action';
      }

      return { sent: true, ...results };
    },
  };
}
