/**
 * Voice leg: raw Twilio Media Streams <-> OpenAI GPT-Live-1 bridge.
 *
 * Pattern adapted from Twilio's official sample
 * (github.com/pkamp3/speech-assistant-openai-gpt-live-1-node), extended with:
 *   - per-call session config built from the caller's profile (greet by name),
 *   - the caller's phone number passed in via a <Stream><Parameter>,
 *   - tool calls (lookup_profile / check_bag_status / arrange_delivery) whose
 *     handlers are JS closures with direct access to the caller context,
 *   - live transcript + tool events published to the dashboard hub,
 *   - end-of-call observation/summary write-back (also surfaced live in the UI).
 *
 * Registers two routes on the shared Fastify app:
 *   POST/GET /incoming-call  -> TwiML that <Connect><Stream>s to /media-stream
 *   WS       /media-stream    -> the audio bridge
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import WsClient from 'ws';
import type { WebSocket as TwilioSocket } from 'ws';

import { config, OPENAI_GPT_LIVE_WS, USER_AGENT, TWILIO_AUDIO_FORMAT } from '../config.js';
import { getProfile, normalizePhone, type Profile } from '../store.js';
import { live } from '../live/hub.js';
import {
  buildVoiceInstructions,
  buildOpening,
  buildDelegationInstructions,
  VOICE_TOOLS,
} from './prompts.js';
import { summarizeAndStore } from './summary.js';
import { runVoiceTool } from './tools.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function registerVoiceRoutes(app: FastifyInstance): void {
  // --- TwiML webhook: answer the call and start a bidirectional Media Stream.
  app.all('/incoming-call', async (request: FastifyRequest, reply) => {
    const host = (request.headers['x-forwarded-host'] as string) || request.headers.host;
    const body = (request.body ?? {}) as Record<string, string>;
    const from = body.From ?? '';
    console.log(`[voice] incoming call from ${from || '(unknown)'}`);

    const twiml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Response><Connect><Stream url="wss://${host}/media-stream">` +
      `<Parameter name="from" value="${xmlEscape(from)}"/>` +
      `</Stream></Connect></Response>`;
    reply.type('text/xml').send(twiml);
  });

  // --- Media Stream WebSocket: bridge Twilio audio <-> GPT-Live.
  app.get('/media-stream', { websocket: true }, (twilioWs: TwilioSocket) => {
    console.log('[voice] Twilio media stream connected');

    let streamSid: string | null = null;
    let callSid: string | null = null;
    let fromNumber = '';
    let profile: Profile | undefined;
    let sessionRequested = false;
    let sessionReady = false;
    let finalized = false;

    const openAiWs = new WsClient(OPENAI_GPT_LIVE_WS, {
      headers: { Authorization: `Bearer ${config.openaiApiKey}`, 'User-Agent': USER_AGENT },
    });

    const sendOA = (event: unknown) => {
      if (openAiWs.readyState === WsClient.OPEN) openAiWs.send(JSON.stringify(event));
    };

    const finalize = async () => {
      if (finalized) return;
      finalized = true;
      try { twilioWs.close(); } catch { /* noop */ }
      try { openAiWs.close(); } catch { /* noop */ }

      // Call is over: tell the dashboard, then generate + store + publish the summary.
      live.endCall(callSid);
      if (!fromNumber) {
        console.warn('[voice] call ended with no caller number — not summarizing.');
        return;
      }
      live.summaryGenerating();
      try {
        await summarizeAndStore(fromNumber, live.transcriptText());
      } finally {
        live.summaryDone();
      }
    };

    const startSession = () => {
      if (sessionRequested || !fromNumber || openAiWs.readyState !== WsClient.OPEN) return;
      sessionRequested = true;

      const firstName = profile?.firstName ?? 'there';
      console.log(`[voice] starting GPT-Live session for ${fromNumber} (${firstName})`);

      sendOA({
        type: 'session.start',
        session: {
          model: config.gptLiveModel,
          instructions: buildVoiceInstructions(fromNumber, profile),
          audio: { format: TWILIO_AUDIO_FORMAT, output: { voice: config.gptLiveVoice } },
          delegation: {
            type: 'responses',
            responses: {
              model: config.delegationModel,
              instructions: buildDelegationInstructions(),
              tools: VOICE_TOOLS,
            },
          },
        },
      });
    };

    // ---- OpenAI GPT-Live events ----
    openAiWs.on('open', () => {
      console.log('[voice] connected to GPT-Live-1');
      startSession();
    });

    openAiWs.on('message', async (data: WsClient.RawData) => {
      let event: any;
      try { event = JSON.parse(data.toString()); } catch { return; }

      if (config.logEvents && event.type !== 'session.output_audio.delta') {
        console.log('[voice][event]', event.type);
      }

      try {
        if (event.type === 'session.started') {
          sessionReady = true;
          console.log('[voice] GPT-Live session id:', event.session?.id);
          const opening = buildOpening(profile?.firstName ?? 'there');
          live.setOpening(opening);
          // Make the assistant speak first with our exact opening line.
          sendOA({ type: 'session.instructions.append', delegation_id: null,
            content: `Your first spoken line on this call is, verbatim: "${opening}"` });
          sendOA({ type: 'session.commentary.append', delegation_id: null, content: opening });
        } else if (event.type === 'session.output_audio.delta' && streamSid && twilioWs.readyState === WsClient.OPEN) {
          twilioWs.send(JSON.stringify({ event: 'media', streamSid, media: { payload: event.delta } }));
        } else if (
          event.type === 'response.event' &&
          event.event?.type === 'response.output_item.done' &&
          event.event.item?.type === 'function_call' &&
          event.event.item.status === 'completed'
        ) {
          const { call_id, name, arguments: args } = event.event.item;
          console.log('[voice] tool call:', name, args);
          const rowId = live.toolStart(name);
          const { output, label } = await runVoiceTool(name, profile);
          live.toolDone(rowId, label);
          sendOA({ type: 'response.item.create',
            item: { type: 'function_call_output', call_id, output: JSON.stringify(output) } });
          sendOA({ type: 'response.create' });
        } else if (event.type === 'session.output_transcript.delta') {
          live.appendDelta('agent', event.delta);
        } else if (event.type === 'session.input_transcript.delta') {
          live.appendDelta('caller', event.delta);
        } else if (event.type === 'error') {
          console.error('[voice] GPT-Live error:', event.error);
        }
      } catch (err) {
        console.error('[voice] error handling GPT-Live message:', err);
      }
    });

    openAiWs.on('close', (code: number, reason: Buffer) => {
      console.log('[voice] disconnected from GPT-Live', code, reason.toString());
      void finalize();
    });
    openAiWs.on('error', (err: Error) => {
      console.error('[voice] OpenAI WebSocket error:', err.message);
      void finalize();
    });

    // ---- Twilio Media Stream events ----
    twilioWs.on('message', (raw: Buffer) => {
      let data: any;
      try { data = JSON.parse(raw.toString()); } catch { return; }

      if (data.event === 'media' && sessionReady && openAiWs.readyState === WsClient.OPEN) {
        sendOA({ type: 'session.input_audio.append', audio: data.media.payload });
      } else if (data.event === 'start') {
        streamSid = data.start.streamSid;
        callSid = data.start.callSid ?? null;
        fromNumber = normalizePhone(data.start.customParameters?.from);
        profile = getProfile(fromNumber);
        console.log(`[voice] stream started: streamSid=${streamSid} callSid=${callSid} from=${fromNumber} profile=${profile ? 'found' : 'MISSING'}`);
        live.beginCall(callSid, fromNumber);
        // The profile lookup happens here, BEFORE the agent answers: show it as a
        // tool call, and the record is handed to the agent in its instructions.
        void (async () => {
          const rowId = live.toolStart('lookup_profile');
          await sleep(700);
          live.toolDone(rowId, profile ? `profile retrieved for ${fromNumber}` : `no profile found for ${fromNumber}`);
        })();
        startSession();
      } else if (data.event === 'stop') {
        console.log('[voice] stream stopped');
        void finalize();
      }
    });

    twilioWs.on('close', () => {
      console.log('[voice] Twilio media stream disconnected');
      void finalize();
    });
    twilioWs.on('error', () => { void finalize(); });
  });
}
