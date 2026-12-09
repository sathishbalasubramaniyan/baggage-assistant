/**
 * Verifies the OPENAI_API_KEY in .env can do everything this app needs — nothing more.
 *
 *   npm run check:openai
 *
 * REQUIRED (the app breaks without these):
 *   1. POST /v1/responses with the WhatsApp/summary model, with a function tool
 *      (this is exactly what the WhatsApp agent and the end-of-call summarizer do).
 *   2. WebSocket wss://api.openai.com/v1/live/sessions: session.start with the
 *      GPT-Live model + Responses delegation model -> session.started
 *      (this is exactly what the voice bridge does; no audio is sent).
 * INFORMATIONAL (the app never calls these; failure here is harmless):
 *   - GET /v1/models/{model} for each configured model.
 *
 * Costs a fraction of a cent. Never prints the key.
 */
import WsClient from 'ws';
import { config, OPENAI_GPT_LIVE_WS, OPENAI_RESPONSES_URL, USER_AGENT, TWILIO_AUDIO_FORMAT } from '../src/config.js';

const results: { name: string; required: boolean; ok: boolean; detail: string }[] = [];
const record = (name: string, required: boolean, ok: boolean, detail: string) => {
  results.push({ name, required, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${required ? '[required]     ' : '[informational]'} ${name}${detail ? `  — ${detail}` : ''}`);
};

const auth = { Authorization: `Bearer ${config.openaiApiKey}` };

async function checkModelListing(model: string) {
  const res = await fetch(`https://api.openai.com/v1/models/${model}`, { headers: auth });
  record(`GET /v1/models/${model}`, false, res.ok, res.ok ? '' : `HTTP ${res.status} (app does not use this endpoint)`);
}

async function checkResponses(model: string) {
  const res = await fetch(OPENAI_RESPONSES_URL, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
    body: JSON.stringify({
      model,
      store: false,
      input: 'Reply with the single word: ok',
      max_output_tokens: 32,
      tools: [{
        type: 'function', name: 'noop', description: 'Unused tool, present to prove function tools are allowed.',
        parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
      }],
    }),
  });
  const body = await res.text();
  record(`POST /v1/responses (model ${model}, function tools, store:false)`, true, res.ok,
    res.ok ? '' : `HTTP ${res.status}: ${body.slice(0, 300)}`);
}

function checkLive(): Promise<void> {
  return new Promise((resolve) => {
    const label = `WS /v1/live/sessions (model ${config.gptLiveModel}, delegation ${config.delegationModel})`;
    const ws = new WsClient(OPENAI_GPT_LIVE_WS, { headers: { ...auth, 'User-Agent': USER_AGENT } });
    let done = false;
    const finish = (ok: boolean, detail = '') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      record(label, true, ok, detail);
      try { ws.close(); } catch { /* noop */ }
      resolve();
    };
    const timer = setTimeout(() => finish(false, 'timed out waiting for session.started'), 20000);
    ws.on('open', () => {
      ws.send(JSON.stringify({
        type: 'session.start',
        session: {
          model: config.gptLiveModel,
          instructions: 'Connectivity check.',
          audio: { format: TWILIO_AUDIO_FORMAT, output: { voice: config.gptLiveVoice } },
          delegation: {
            type: 'responses',
            responses: {
              model: config.delegationModel,
              instructions: 'Connectivity check.',
              tools: [{
                type: 'function', name: 'noop', description: 'Unused.',
                parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
              }],
            },
          },
        },
      }));
    });
    ws.on('message', (d: WsClient.RawData) => {
      const ev = JSON.parse(d.toString());
      if (ev.type === 'session.started') finish(true, `session ${ev.session?.id ?? ''}`.trim());
      else if (ev.type === 'error') finish(false, JSON.stringify(ev.error).slice(0, 300));
    });
    ws.on('unexpected-response', (_req, res) => finish(false, `HTTP ${res.statusCode} on WebSocket upgrade`));
    ws.on('error', (e: Error) => finish(false, e.message));
    ws.on('close', (code: number, reason: Buffer) => finish(false, `closed before session.started (code ${code} ${reason.toString()})`));
  });
}

async function main() {
  if (!config.openaiApiKey) {
    console.error('OPENAI_API_KEY is not set in .env');
    process.exit(1);
  }
  console.log(`Key: set (length ${config.openaiApiKey.length}, prefix ${config.openaiApiKey.slice(0, 7)}…)\n`);

  const models = [...new Set([config.gptLiveModel, config.delegationModel, config.whatsappModel, config.summaryModel])];
  await checkResponses(config.whatsappModel);
  if (config.summaryModel !== config.whatsappModel) await checkResponses(config.summaryModel);
  await checkLive();
  for (const m of models) await checkModelListing(m);

  const failedRequired = results.filter((r) => r.required && !r.ok);
  console.log(failedRequired.length
    ? `\n${failedRequired.length} REQUIRED check(s) failed — this key will not run the demo.`
    : '\nAll required checks passed — this key can run the demo.');
  process.exit(failedRequired.length ? 1 : 0);
}

main();
