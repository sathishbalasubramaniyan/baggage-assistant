/**
 * Entry point: seed the in-memory store, then start the server.
 */
import { config } from './config.js';
import { seed } from './store.js';
import { startServer } from './server.js';

function preflight(): void {
  if (!config.openaiApiKey) {
    console.error('FATAL: OPENAI_API_KEY is not set. Copy .env.example to .env and fill it in.');
    process.exit(1);
  }
  if (!config.voiceOnly) {
    const missing = [
      ['TWILIO_ACCOUNT_SID', config.twilioAccountSid],
      ['TWILIO_AUTH_TOKEN', config.twilioAuthToken],
      ['TWILIO_API_KEY', config.twilioApiKey],
      ['TWILIO_API_SECRET', config.twilioApiSecret],
      ['TWILIO_CONVERSATION_CONFIGURATION_ID', config.conversationConfigurationId],
      ['TWILIO_WHATSAPP_NUMBER', config.twilioWhatsappNumber],
    ].filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) {
      console.error(
        `FATAL: full mode needs these env vars: ${missing.join(', ')}.\n` +
          'Run the Twilio setup first, or start with VOICE_ONLY=true to test the call leg only.',
      );
      process.exit(1);
    }
  }
}

async function main(): Promise<void> {
  preflight();
  seed();
  await startServer();
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
