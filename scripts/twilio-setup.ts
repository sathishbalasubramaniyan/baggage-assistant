/**
 * One-time Twilio setup for the demo. Creates:
 *   1. A minimal Memory Store (required for the Orchestrator config; memory stays
 *      effectively unused — memoryExtractionEnabled:false and TAC memoryMode:'never').
 *   2. A Conversation Orchestrator configuration with a WhatsApp passive-capture
 *      rule for the demo number, delivering events to TAC's /webhook.
 *   3. A twilio/location Content template (dummy driver coords) for the WhatsApp finale.
 *   4. Sets the number's Voice webhook to /incoming-call.
 *
 * Prints the IDs to paste into .env. Run once.
 *
 *   npm run twilio:setup
 *
 * Memory + Orchestrator configs use REST (not in twilio-node v5); Content and
 * incoming-number updates use the helper SDK. Verify the Orchestrator->TAC
 * delivery wiring (statusCallbacks -> /webhook) against the TAC quickstart live.
 */
import { config } from '../src/config.js';
import { twilioClient, twilioRest, MEMORY_STORES_URL, CO_CONFIGURATIONS_URL } from '../src/twilio.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const STORE_NAME = 'sb-airlines-baggage';

/** The stores list returns an array of string IDs; resolve each to its detail. */
async function findStoreIdByName(name: string): Promise<string | undefined> {
  const { json } = await twilioRest('GET', MEMORY_STORES_URL);
  const ids: string[] = json.stores ?? [];
  for (const id of ids) {
    const { json: detail } = await twilioRest('GET', `${MEMORY_STORES_URL}/${id}`);
    if (detail.displayName === name) return id;
  }
  return undefined;
}

async function createMemoryStore(): Promise<string> {
  const existing = await findStoreIdByName(STORE_NAME);
  if (existing) {
    console.log('  reusing existing memory store');
    return existing;
  }
  console.log('Creating memory store...');
  await twilioRest('POST', MEMORY_STORES_URL, {
    displayName: STORE_NAME,
    description: 'Minimal store for Baggage Assistant demo (memory extraction off)',
  });
  // Store creation is async (202). Poll until it appears ACTIVE, then return its id.
  for (let i = 0; i < 10; i++) {
    await sleep(2000);
    const id = await findStoreIdByName(STORE_NAME);
    if (id) return id;
  }
  throw new Error('Memory store did not become available in time; check the Console.');
}

async function main() {
  const client = twilioClient();
  const number = config.twilioPhoneNumber;
  const waAddr = config.twilioWhatsappNumber || (number ? `whatsapp:${number}` : '');
  const domain = config.publicDomain;
  if (!number) throw new Error('TWILIO_PHONE_NUMBER not set.');
  if (!waAddr) throw new Error('TWILIO_WHATSAPP_NUMBER not set.');
  if (!domain) throw new Error('TWILIO_VOICE_PUBLIC_DOMAIN not set.');

  console.log('\n=== Twilio setup ===\n');

  // 1) Memory store.
  const memoryStoreId = await createMemoryStore();
  console.log('  memoryStoreId =', memoryStoreId);

  // 2) Conversation configuration with WhatsApp passive capture.
  //    The create response does not echo the id, and re-runs must not duplicate,
  //    so resolve/reuse by displayName.
  const CONFIG_NAME = 'sb-airlines-baggage-whatsapp';
  const findConfigIdByName = async (name: string): Promise<string | undefined> => {
    const { json } = await twilioRest('GET', CO_CONFIGURATIONS_URL);
    const configs: any[] = json.configurations ?? json.contents ?? json.data ?? [];
    return configs.find((c) => c.displayName === name)?.id;
  };

  let conversationConfigurationId = await findConfigIdByName(CONFIG_NAME);
  if (conversationConfigurationId) {
    console.log('  reusing existing conversation configuration');
  } else {
    console.log('Creating conversation configuration (WhatsApp passive capture)...');
    await twilioRest('POST', CO_CONFIGURATIONS_URL, {
      displayName: CONFIG_NAME,
      description: 'Baggage Assistant WhatsApp capture -> TAC',
      conversationGroupingType: 'GROUP_BY_PARTICIPANT_ADDRESSES_AND_CHANNEL_TYPE',
      memoryStoreId,
      memoryExtractionEnabled: false,
      channelSettings: {
        WHATSAPP: {
          statusTimeouts: { inactive: 15, closed: 60 },
          captureRules: [
            { from: '*', to: waAddr },
            { from: waAddr, to: '*' },
          ],
        },
      },
      statusCallbacks: [{ url: `https://${domain}/webhook`, method: 'POST' }],
    });
    conversationConfigurationId = await findConfigIdByName(CONFIG_NAME);
  }
  console.log('  conversationConfigurationId =', conversationConfigurationId);

  // 3) twilio/location Content template (helper SDK).
  console.log('Creating twilio/location Content template...');
  const content = await client.content.v1.contents.create({
    friendlyName: 'sb_airlines_driver_location',
    language: 'en',
    types: {
      'twilio/text': { body: 'Your delivery driver is en route. Live location:' },
      'twilio/location': {
        latitude: config.driver.lat,
        longitude: config.driver.lng,
        label: config.driver.label,
      },
    },
  } as any);
  const driverLocationContentSid: string = (content as any).sid;
  console.log('  DRIVER_LOCATION_CONTENT_SID =', driverLocationContentSid);

  // 4) Voice webhook (helper SDK).
  console.log('Setting Voice webhook...');
  const nums = await client.incomingPhoneNumbers.list({ phoneNumber: number, limit: 5 });
  if (nums.length) {
    const voiceUrl = `https://${domain}/incoming-call`;
    await client.incomingPhoneNumbers(nums[0].sid).update({ voiceUrl, voiceMethod: 'POST' });
    console.log('  voiceUrl =', voiceUrl);
  } else {
    console.log('  WARNING: number not found; set the Voice webhook manually.');
  }

  console.log('\n=== Add these to your .env ===');
  console.log(`TWILIO_MEMORY_STORE_ID=${memoryStoreId}`);
  console.log(`TWILIO_CONVERSATION_CONFIGURATION_ID=${conversationConfigurationId}`);
  console.log(`DRIVER_LOCATION_CONTENT_SID=${driverLocationContentSid}`);
  console.log('');
}

main().catch((err) => { console.error(err); process.exit(1); });
