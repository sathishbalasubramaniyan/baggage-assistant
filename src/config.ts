/**
 * Centralized environment / configuration loading.
 * Loads .env once and exposes typed getters + model constants.
 */
import dotenv from 'dotenv';

dotenv.config();

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    if (fallback !== undefined) return fallback;
    return '';
  }
  return v;
}

export const config = {
  openaiApiKey: env('OPENAI_API_KEY'),

  // Models
  gptLiveModel: env('GPTLIVE_MODEL', 'gpt-live-1'),
  delegationModel: env('DELEGATION_MODEL', 'gpt-5.6-terra'),
  gptLiveVoice: env('GPTLIVE_VOICE', 'marin'),
  summaryModel: env('SUMMARY_MODEL', 'gpt-5.6-terra'),
  whatsappModel: env('WHATSAPP_MODEL', 'gpt-5.6-terra'),

  // Server
  port: Number(env('PORT', '8080')),
  publicDomain: env('TWILIO_VOICE_PUBLIC_DOMAIN'),
  voiceOnly: env('VOICE_ONLY', 'false').toLowerCase() === 'true',
  // Dev aids: replay a scripted call through the dashboard; log GPT-Live event types.
  enableSimulator: env('ENABLE_SIMULATOR', 'false').toLowerCase() === 'true',
  logEvents: env('LOG_EVENTS', 'false').toLowerCase() === 'true',

  // Twilio
  twilioAccountSid: env('TWILIO_ACCOUNT_SID'),
  twilioAuthToken: env('TWILIO_AUTH_TOKEN'),
  twilioApiKey: env('TWILIO_API_KEY'),
  twilioApiSecret: env('TWILIO_API_SECRET'),
  twilioPhoneNumber: env('TWILIO_PHONE_NUMBER'),
  twilioWhatsappNumber: env('TWILIO_WHATSAPP_NUMBER'), // whatsapp:+...
  conversationConfigurationId: env('TWILIO_CONVERSATION_CONFIGURATION_ID'),
  memoryStoreId: env('TWILIO_MEMORY_STORE_ID'),
  driverLocationContentSid: env('DRIVER_LOCATION_CONTENT_SID'),

  // Demo data
  customerPhone: env('CUSTOMER_PHONE'),
  driver: {
    phone: env('DRIVER_PHONE', '+14155550142'),
    lat: Number(env('DRIVER_LAT', '37.621595')),
    lng: Number(env('DRIVER_LNG', '-122.378886')),
    label: env('DRIVER_LABEL', 'Delivery driver — en route'),
  },
};

export const OPENAI_GPT_LIVE_WS = 'wss://api.openai.com/v1/live/sessions';
export const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
export const USER_AGENT = 'sb-airlines-baggage-assistant/1.0.0';

/** Twilio Media Streams audio is always 8kHz G.711 μ-law. */
export const TWILIO_AUDIO_FORMAT = { type: 'audio/pcmu', rate: 8000 } as const;
