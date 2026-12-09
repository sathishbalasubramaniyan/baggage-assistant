/**
 * Point Twilio at whichever host is in TWILIO_VOICE_PUBLIC_DOMAIN — use it when
 * switching between ngrok and a deployed host (e.g. Render). Changes two things:
 *   1. the demo number's Voice webhook      -> https://<domain>/incoming-call
 *   2. the Orchestrator configuration's callback (the one ending in /webhook)
 *                                           -> https://<domain>/webhook
 *
 * DRY-RUN by default (read-only). Pass --apply to change anything.
 *
 *   npm run twilio:repoint              # show the plan
 *   npm run twilio:repoint -- --apply   # do it
 *
 * Tip: preview a host without editing .env:
 *   TWILIO_VOICE_PUBLIC_DOMAIN=my-app.onrender.com npm run twilio:repoint
 */
import { config } from '../src/config.js';
import { twilioClient, twilioRest, CO_CONFIGURATIONS_URL } from '../src/twilio.js';

const APPLY = process.argv.includes('--apply');
const log = (...a: unknown[]) => console.log(...a);
const plan = (...a: unknown[]) => console.log(APPLY ? '[APPLY]' : '[DRY-RUN]', ...a);

async function main() {
  const domain = config.publicDomain;
  if (!domain) throw new Error('TWILIO_VOICE_PUBLIC_DOMAIN is not set.');
  if (/[:/]/.test(domain)) {
    throw new Error(`TWILIO_VOICE_PUBLIC_DOMAIN must be a bare hostname (no https://, no path). Got: ${domain}`);
  }
  if (!config.twilioPhoneNumber) throw new Error('TWILIO_PHONE_NUMBER is not set.');
  if (!config.conversationConfigurationId) throw new Error('TWILIO_CONVERSATION_CONFIGURATION_ID is not set.');

  const voiceUrl = `https://${domain}/incoming-call`;
  const webhookUrl = `https://${domain}/webhook`;
  log(`\n=== Repointing Twilio to ${domain} ===  mode=${APPLY ? 'APPLY' : 'DRY-RUN'}\n`);

  // 1) Orchestrator configuration callback (PUT replaces the whole resource).
  log('--- Conversation Orchestrator configuration ---');
  const { json } = await twilioRest('GET', CO_CONFIGURATIONS_URL);
  const configs: any[] = json.configurations ?? [];
  const cfg = configs.find((c) => c.id === config.conversationConfigurationId);
  if (!cfg) {
    throw new Error(`Configuration ${config.conversationConfigurationId} not found. Check TWILIO_CONVERSATION_CONFIGURATION_ID.`);
  }
  const current: Array<{ url: string; method?: string }> = cfg.statusCallbacks ?? [];
  log(`  ${cfg.id} (${cfg.displayName})`);
  log(`  current callbacks: ${current.map((c) => c.url).join(', ') || '(none)'}`);

  let matched = false;
  const next = current.map((c) => {
    if (c.url.endsWith('/webhook')) { matched = true; return { ...c, url: webhookUrl }; }
    return c;
  });
  if (!matched) next.push({ url: webhookUrl, method: 'POST' });

  if (JSON.stringify(next) === JSON.stringify(current)) {
    log('  already points at the right URL — no change');
  } else {
    plan(`set callback -> ${webhookUrl}`);
    if (APPLY) {
      const body: Record<string, unknown> = { channelSettings: cfg.channelSettings, statusCallbacks: next };
      for (const k of ['displayName', 'description', 'conversationGroupingType', 'memoryStoreId',
        'memoryExtractionEnabled', 'intelligenceConfigurationIds']) {
        if (cfg[k] !== undefined) body[k] = cfg[k];
      }
      await twilioRest('PUT', `${CO_CONFIGURATIONS_URL}/${cfg.id}`, body);
    }
  }

  // 2) The number's Voice webhook.
  log('\n--- Phone number Voice webhook ---');
  const client = twilioClient();
  const nums = await client.incomingPhoneNumbers.list({ phoneNumber: config.twilioPhoneNumber, limit: 5 });
  if (!nums.length) throw new Error(`Number ${config.twilioPhoneNumber} not found on this account.`);
  const n = nums[0];
  log(`  ${n.phoneNumber}  current voiceUrl: ${n.voiceUrl || '(none)'}`);
  if (n.voiceUrl === voiceUrl && (n.voiceMethod ?? 'POST') === 'POST') {
    log('  already points at the right URL — no change');
  } else {
    plan(`set voiceUrl -> ${voiceUrl} (POST)`);
    if (APPLY) await client.incomingPhoneNumbers(n.sid).update({ voiceUrl, voiceMethod: 'POST' });
  }

  log(`\nDone. ${APPLY ? 'Changes applied.' : 'No changes made (dry-run). Re-run with --apply to execute.'}\n`);
}

main().catch((err) => { console.error(err); process.exit(1); });
