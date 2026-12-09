/**
 * Dashboard routes, mounted on the SAME Fastify app/port as the voice bridge
 * (so the free ngrok tunnel serves everything):
 *   WS   /ws/dashboard   live event stream (see hub.ts)
 *   GET  /dashboard/     the static Next.js export from ui/out
 *   POST /dev/simulate-call   (only when ENABLE_SIMULATOR=true) replays a
 *                              scripted call through the hub for rehearsal
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { WebSocket } from 'ws';

import { config } from '../config.js';
import { live } from './hub.js';
import { simulateCall } from './simulate.js';

export async function registerDashboard(app: FastifyInstance): Promise<void> {
  app.get('/ws/dashboard', { websocket: true }, (socket: WebSocket) => {
    live.attach(socket);
  });

  const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ui/out');
  if (fs.existsSync(path.join(uiDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: uiDir, prefix: '/dashboard/' });
    app.get('/dashboard', async (_req, reply) => reply.redirect('/dashboard/'));
  } else {
    console.warn('[dashboard] ui/out not found — run `npm run ui:install && npm run ui:build` to enable /dashboard');
    app.get('/dashboard', async (_req, reply) =>
      reply.type('text/plain').send('Dashboard not built yet. Run: npm run ui:install && npm run ui:build'));
  }

  if (config.enableSimulator) {
    app.post('/dev/simulate-call', async (_req, reply) => {
      void simulateCall();
      reply.send({ started: true });
    });
    console.log('[dashboard] simulator enabled: POST /dev/simulate-call');
  }
}
