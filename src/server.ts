/**
 * Server wiring — ONE Fastify app on ONE port (so one ngrok tunnel serves
 * everything via path routing):
 *   - /incoming-call, /media-stream   -> raw GPT-Live voice bridge (no TAC)
 *   - /webhook (+ TAC's routes)        -> TAC WhatsApp (Orchestrator + Responses API)
 *
 * We build the Fastify instance, register our voice routes, then hand the same
 * instance to TACServer via `fastifyInstance`. TAC guards against double plugin
 * registration, and TACServer.start() calls listen().
 *
 * VOICE_ONLY=true skips TAC entirely so you can test the phone call before the
 * Conversation Orchestrator config / Twilio creds exist.
 */
import Fastify from 'fastify';
import formbody from '@fastify/formbody';
import websocket from '@fastify/websocket';

import { config } from './config.js';
import { registerVoiceRoutes } from './voice/bridge.js';
import { registerDashboard } from './live/routes.js';

export async function startServer(): Promise<void> {
  const app = Fastify({ trustProxy: true });

  // Register plugins our voice routes depend on BEFORE defining the routes.
  await app.register(formbody);
  await app.register(websocket);

  app.get('/', async () => ({ status: 'ok', service: 'sb-airlines-baggage-assistant' }));
  registerVoiceRoutes(app);
  await registerDashboard(app); // WS /ws/dashboard + static UI at /dashboard

  if (config.voiceOnly) {
    await app.listen({ host: '0.0.0.0', port: config.port });
    console.log(`[server] VOICE-ONLY mode listening on :${config.port}`);
    console.log(`[server] Point your Twilio Voice webhook at https://${config.publicDomain || '<domain>'}/incoming-call`);
    return;
  }

  // Full mode: add the TAC WhatsApp leg onto the same Fastify instance.
  const { TAC, TACConfig, TACServer, WhatsAppChannel } = await import('twilio-agent-connect');
  const { registerWhatsApp } = await import('./whatsapp/handler.js');

  const tac = await TAC.create({ config: TACConfig.fromEnv() });
  const whatsapp = new WhatsAppChannel(tac, { memoryMode: 'never' });
  registerWhatsApp(tac, whatsapp);

  const server = new TACServer(tac, {
    fastifyInstance: app,
    messagingChannels: [whatsapp],
    host: '0.0.0.0',
    port: config.port,
  });

  await server.start();
  console.log(`[server] FULL mode (voice + WhatsApp) listening on :${config.port}`);
  console.log(`[server] Voice webhook:    https://${config.publicDomain || '<domain>'}/incoming-call`);
  console.log(`[server] WhatsApp webhook: https://${config.publicDomain || '<domain>'}/webhook`);
}
