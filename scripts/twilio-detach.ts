/**
 * Detach the demo Twilio number from prior configurations so this demo runs
 * cleanly. DRY-RUN by default — prints what it finds and would change. Pass
 * --apply to actually mutate.
 *
 *   npm run twilio:detach                      # dry run (safe)
 *   npm run twilio:detach -- --apply           # perform the changes
 *   npm run twilio:detach -- --apply --reset-webhooks  # also reset number webhooks
 *
 * Inspects and (with --apply) cleans:
 *   - Conversation Orchestrator configs: removes capture rules referencing this number.
 *   - Messaging Services: removes the number from any sender pool.
 *   - Classic Conversations address configurations bound to this number.
 *   - The number's Voice/SMS webhooks (only with --reset-webhooks).
 *
 * Review the dry-run output before using --apply. Orchestrator ControlPlane
 * shapes are accessed via REST (not in twilio-node v5); verify live.
 */
import { config } from '../src/config.js';
import { twilioClient, twilioRest, CO_CONFIGURATIONS_URL } from '../src/twilio.js';

const APPLY = process.argv.includes('--apply');
const RESET_WEBHOOKS = process.argv.includes('--reset-webhooks');

const number = config.twilioPhoneNumber;
const waAddr = config.twilioWhatsappNumber || (number ? `whatsapp:${number}` : '');

const log = (...a: unknown[]) => console.log(...a);
const plan = (...a: unknown[]) => console.log(APPLY ? '[APPLY]' : '[DRY-RUN]', ...a);

function ruleMatchesNumber(rule: { from?: string; to?: string }): boolean {
  return [rule.from, rule.to].filter(Boolean).some((v) => v === number || v === waAddr);
}

async function main() {
  if (!number) throw new Error('TWILIO_PHONE_NUMBER not set.');
  const client = twilioClient();
  log(`\n=== Detaching ${number} (${waAddr}) ===  mode=${APPLY ? 'APPLY' : 'DRY-RUN'}\n`);

  // 1) Conversation Orchestrator configurations (REST).
  log('--- Conversation Orchestrator configurations ---');
  try {
    const { json } = await twilioRest('GET', CO_CONFIGURATIONS_URL);
    const configs: any[] = json.configurations ?? json.contents ?? json.data ?? [];
    if (!configs.length) log('  (none found)');
    for (const cfg of configs) {
      const id = cfg.id ?? cfg.sid;
      const channelSettings = cfg.channelSettings ?? {};
      let touched = false;
      const newSettings: Record<string, any> = {};
      for (const [channel, settings] of Object.entries<any>(channelSettings)) {
        const rules: any[] = settings?.captureRules ?? [];
        const kept = rules.filter((r) => !ruleMatchesNumber(r));
        if (kept.length !== rules.length) {
          touched = true;
          log(`  config ${id} [${channel}]: removing ${rules.length - kept.length} capture rule(s) for this number`);
        }
        newSettings[channel] = { ...settings, captureRules: kept };
      }
      if (touched) {
        plan(`update configuration ${id} capture rules (PUT, full-replace)`);
        if (APPLY) {
          // UpdateConfiguration is PUT /v2/ControlPlane/Configurations/{Sid} and
          // replaces the whole resource — rebuild the full body from the fetched
          // config with the pruned channelSettings.
          const body: Record<string, unknown> = { channelSettings: newSettings };
          if (cfg.displayName !== undefined) body.displayName = cfg.displayName;
          if (cfg.description !== undefined) body.description = cfg.description;
          if (cfg.conversationGroupingType !== undefined) body.conversationGroupingType = cfg.conversationGroupingType;
          if (cfg.memoryStoreId !== undefined) body.memoryStoreId = cfg.memoryStoreId;
          if (cfg.memoryExtractionEnabled !== undefined) body.memoryExtractionEnabled = cfg.memoryExtractionEnabled;
          if (cfg.statusCallbacks !== undefined) body.statusCallbacks = cfg.statusCallbacks;
          if (cfg.intelligenceConfigurationIds !== undefined) body.intelligenceConfigurationIds = cfg.intelligenceConfigurationIds;
          await twilioRest('PUT', `${CO_CONFIGURATIONS_URL}/${id}`, body);
        }
      }
    }
  } catch (err) {
    log('  (could not inspect configurations)', String(err));
  }

  // 2) Messaging Services sender pools (helper).
  log('\n--- Messaging Services ---');
  try {
    const services = await client.messaging.v1.services.list({ limit: 50 });
    for (const svc of services) {
      const nums = await client.messaging.v1.services(svc.sid).phoneNumbers.list({ limit: 100 });
      const match = nums.find((n) => n.phoneNumber === number);
      if (match) {
        plan(`remove ${number} from Messaging Service ${svc.sid} (${svc.friendlyName})`);
        if (APPLY) await client.messaging.v1.services(svc.sid).phoneNumbers(match.sid).remove();
      }
    }
  } catch (err) {
    log('  (could not list messaging services)', String(err));
  }

  // 3) Classic Conversations address configurations (helper).
  log('\n--- Classic Conversations address configurations ---');
  try {
    const addrs = await client.conversations.v1.addressConfigurations.list({ limit: 100 });
    for (const a of addrs as any[]) {
      if (a.address === number || a.address === waAddr) {
        plan(`remove address configuration ${a.sid} for ${a.address} (type=${a.type})`);
        if (APPLY) await client.conversations.v1.addressConfigurations(a.sid).remove();
      }
    }
  } catch (err) {
    log('  (could not list address configurations)', String(err));
  }

  // 4) Number webhooks (helper).
  log('\n--- Incoming phone number webhooks ---');
  try {
    const list = await client.incomingPhoneNumbers.list({ phoneNumber: number, limit: 5 });
    if (!list.length) log(`  number ${number} not found on this account`);
    for (const n of list) {
      log(`  ${n.phoneNumber} sid=${n.sid}`);
      log(`    voiceUrl=${n.voiceUrl || '(none)'} voiceApplicationSid=${n.voiceApplicationSid || '(none)'}`);
      log(`    smsUrl=${n.smsUrl || '(none)'} smsApplicationSid=${n.smsApplicationSid || '(none)'}`);
      if (RESET_WEBHOOKS) {
        const voiceUrl = `https://${config.publicDomain}/incoming-call`;
        plan(`set voiceUrl=${voiceUrl}, clear smsUrl/applicationSids on ${n.sid}`);
        if (APPLY) {
          await client.incomingPhoneNumbers(n.sid).update({
            voiceUrl,
            voiceMethod: 'POST',
            voiceApplicationSid: '',
            smsUrl: '',
            smsApplicationSid: '',
          });
        }
      } else {
        log('    (pass --reset-webhooks to point Voice at /incoming-call and clear SMS routing)');
      }
    }
  } catch (err) {
    log('  (could not list incoming numbers)', String(err));
  }

  log(`\nDone. ${APPLY ? 'Changes applied.' : 'No changes made (dry-run). Re-run with --apply to execute.'}\n`);
}

main().catch((err) => { console.error(err); process.exit(1); });
