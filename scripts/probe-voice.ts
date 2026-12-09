/**
 * Voice reliability probe — answers "how often does the agent actually call its tools?"
 *
 *   npm run probe:voice -- --runs=6
 *
 * Plays N scripted callers IN PARALLEL (OpenAI TTS -> 8 kHz mu-law, 20 ms frames,
 * like Twilio) into GPT-Live using the bridge's exact session config and the same
 * tool code (src/voice/tools.ts), then reports per run:
 *   - which tools fired (check_bag_status, arrange_delivery)
 *   - whether the agent stated an outcome WITHOUT having called the tool
 *
 * COST: each run is ~1.5-2 minutes of live voice audio plus a few TTS clips.
 * Needs ffmpeg. Never sends anything to Twilio.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import WsClient from 'ws';

import { config, OPENAI_GPT_LIVE_WS, USER_AGENT, TWILIO_AUDIO_FORMAT } from '../src/config.js';
import { seed, getProfile, normalizePhone } from '../src/store.js';
import { buildVoiceInstructions, buildOpening, buildDelegationInstructions, VOICE_TOOLS } from '../src/voice/prompts.js';
import { runVoiceTool } from '../src/voice/tools.js';

const TRACE = process.argv.includes('--trace');
const IDLE = Number((process.argv.find((a) => a.startsWith('--idle=')) ?? '--idle=0').split('=')[1]);
const RUNS = Number((process.argv.find((a) => a.startsWith('--runs=')) ?? '--runs=4').split('=')[1]);
const OUT = '/tmp/probe';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const UTTERANCES = [
  "Hi, I just landed and I can't find my bags anywhere.",
  "Yes, that's all correct.",
  'Yes please, arrange the delivery.',
  "Yes, that's right, that's where I'm staying.",
  "No, that's everything. Thank you very much.",
];

async function callerAudio(text: string, idx: number): Promise<Buffer> {
  const ulaw = `${OUT}/u${idx}.ulaw`;
  if (fs.existsSync(ulaw)) return fs.readFileSync(ulaw);
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.openaiApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: 'alloy', input: text, response_format: 'pcm' }),
  });
  if (!res.ok) throw new Error(`TTS ${res.status}: ${await res.text()}`);
  fs.writeFileSync(`${OUT}/u${idx}.pcm`, Buffer.from(await res.arrayBuffer()));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 's16le', '-ar', '24000', '-ac', '1',
    '-i', `${OUT}/u${idx}.pcm`, '-ar', '8000', '-ac', '1', '-f', 'mulaw', ulaw]);
  return fs.readFileSync(ulaw);
}

/**
 * Pick the caller's reply from what the agent actually asked (its last question),
 * so the simulated caller stays in step instead of following a fixed script.
 * Returns an index into UTTERANCES, or null if the agent hasn't asked anything.
 */
function pickReply(agentTurn: string, isFirst: boolean): number | null {
  if (isFirst) return 0; // reports the missing bags
  const sentences = agentTurn.split(/(?<=[.?!])\s+/);
  const q = [...sentences].reverse().find((x) => x.includes('?'));
  if (!q) return null;
  const t = q.toLowerCase();
  if (/anything else|help with|assist/.test(t)) return 4;   // "No, that's everything"
  if (/would you like|arrange|deliver/.test(t)) return 2;   // "Yes please, arrange the delivery"
  if (/hotel|fairmont|mason|staying|address/.test(t)) return 3; // "Yes, that's right, that's where I'm staying"
  return 1;                                                  // "Yes, that's all correct"
}

interface RunResult {
  run: number;
  tools: string[];
  turns: { role: string; text: string }[];
  outcomeWithoutCheck: boolean;
  deliveryClaimedWithoutArrange: boolean;
  error?: string;
  seconds: number;
}

const OUTCOME_RE = /transit location|missed transfer|delayed due/i;
const DELIVERY_RE = /(has|have) been (successfully )?arranged|(all|everything is) set|delivery (is|for both bags is) (all )?(set|arranged)/i;

async function runOnce(run: number, audio: Buffer[]): Promise<RunResult> {
  const phone = normalizePhone(config.customerPhone);
  const profile = getProfile(phone)!;
  const started = Date.now();
  const tools: string[] = [];
  const turns: { role: string; text: string }[] = [];
  let agentText = '';
  let outcomeWithoutCheck = false;
  let deliveryClaimedWithoutArrange = false;
  let error: string | undefined;

  const ws = new WsClient(OPENAI_GPT_LIVE_WS, { headers: { Authorization: `Bearer ${config.openaiApiKey}`, 'User-Agent': USER_AGENT } });
  const send = (e: unknown) => ws.readyState === WsClient.OPEN && ws.send(JSON.stringify(e));

  let ready = false;
  let lastActivity = Date.now();
  let agentSpoke = false;
  let busy = false;
  let nextUtt = 0;
  let finishedAt = 0;
  const queue: Buffer[] = [];
  const SILENCE = Buffer.alloc(160, 0xff);

  const addDelta = (role: string, d: string) => {
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.text += d; else turns.push({ role, text: d });
  };

  ws.on('open', () => send({
    type: 'session.start',
    session: {
      model: config.gptLiveModel,
      instructions: buildVoiceInstructions(phone, profile),
      audio: { format: TWILIO_AUDIO_FORMAT, output: { voice: config.gptLiveVoice } },
      delegation: { type: 'responses', responses: { model: config.delegationModel, instructions: buildDelegationInstructions(), tools: VOICE_TOOLS } },
    },
  }));

  const frames = setInterval(() => {
    if (ready) send({ type: 'session.input_audio.append', audio: (queue.shift() ?? SILENCE).toString('base64') });
  }, 20);

  let answeredLen = 0; // agent speech already answered
  const scheduler = setInterval(() => {
    if (!ready || busy || queue.length) return;
    // GPT-Live streams audio continuously (even silence), so "agent finished" is judged
    // from transcript/backend activity, not audio.
    if (!agentSpoke || Date.now() - lastActivity < 6000) return;
    if (agentText.length < answeredLen + 20) return;           // nothing new to answer
    const lastAgent = [...turns].reverse().find((t) => t.role === 'AGENT');
    const pick = pickReply(lastAgent?.text ?? '', nextUtt === 0);
    if (pick === null) {
      if (Date.now() - lastActivity > 25000 && !finishedAt) finishedAt = Date.now() - 6000; // stalled: stop
      return;
    }
    for (let o = 0; o < audio[pick].length; o += 160) queue.push(audio[pick].subarray(o, o + 160));
    nextUtt++;
    answeredLen = agentText.length;
    agentSpoke = false;
    if (pick === 4) finishedAt = Date.now(); // said goodbye: finish after the agent's closing
  }, 250);

  ws.on('message', async (data: WsClient.RawData) => {
    const ev = JSON.parse(data.toString());
    if (TRACE && run === 1 && ev.type !== 'session.output_audio.delta' && !String(ev.type).endsWith('transcript.delta')
        && !String(ev.type).includes('function_call_arguments.delta') && ev.type !== 'response.event:response.output_text.delta') {
      const inner = ev.type === 'response.event' ? `:${ev.event?.type}` : '';
      if (inner !== ':response.output_text.delta') console.log(`  [trace +${((Date.now() - started) / 1000).toFixed(1)}s] ${ev.type}${inner}`);
    }
    if (ev.type === 'session.output_audio.delta') return;
    if (ev.type === 'session.output_transcript.delta') {
      if (TRACE && run === 1 && turns[turns.length - 1]?.role !== 'AGENT') console.log(`  [trace +${((Date.now() - started) / 1000).toFixed(1)}s] AGENT turn starts`);
      addDelta('AGENT', ev.delta); agentText += ev.delta; lastActivity = Date.now(); agentSpoke = true;
      if (!tools.includes('check_bag_status') && OUTCOME_RE.test(agentText)) outcomeWithoutCheck = true;
      if (!tools.includes('arrange_delivery') && DELIVERY_RE.test(agentText)) deliveryClaimedWithoutArrange = true;
      return;
    }
    if (ev.type === 'session.input_transcript.delta') {
      if (TRACE && run === 1 && turns[turns.length - 1]?.role !== 'CALLER') console.log(`  [trace +${((Date.now() - started) / 1000).toFixed(1)}s] CALLER turn starts`);
      addDelta('CALLER', ev.delta); return;
    }
    if (ev.type === 'response.event' || String(ev.type).startsWith('session.delegation')) { lastActivity = Date.now(); agentSpoke = true; }

    if (ev.type === 'session.started') {
      ready = true;
      const opening = buildOpening(profile.firstName);
      send({ type: 'session.instructions.append', delegation_id: null, content: `Your first spoken line on this call is, verbatim: "${opening}"` });
      send({ type: 'session.commentary.append', delegation_id: null, content: opening });
    } else if (ev.type === 'error') {
      error = JSON.stringify(ev.error).slice(0, 200);
    } else if (ev.type === 'response.event' && ev.event?.type === 'response.output_item.done') {
      const item = ev.event.item;
      if (item?.type === 'function_call' && item.status === 'completed') {
        busy = true;
        tools.push(item.name);
        const { output } = await runVoiceTool(item.name, profile);
        send({ type: 'response.item.create', item: { type: 'function_call_output', call_id: item.call_id, output: JSON.stringify(output) } });
        send({ type: 'response.create' });
        lastActivity = Date.now();
        busy = false;
      }
    }
  });
  ws.on('error', (e) => { error = e.message; });

  const deadline = Date.now() + 200000;
  while (Date.now() < deadline) {
    await sleep(500);
    if (finishedAt && Date.now() - finishedAt > 6000) break;
  }
  clearInterval(frames); clearInterval(scheduler);
  try { ws.close(); } catch { /* noop */ }

  return { run, tools, turns, outcomeWithoutCheck, deliveryClaimedWithoutArrange, error, seconds: Math.round((Date.now() - started) / 1000) };
}


/**
 * Idle test: after Baggy asks its first confirmation question, the caller goes silent for
 * `IDLE` seconds. Reports whether the agent spoke again on its own ("are you still there?"),
 * emitted other events, or the session closed. `noFrames` stops sending input audio entirely
 * during the silence (worst case if a phone mute stops the audio stream).
 */
async function runIdle(run: number, audio: Buffer[], noFrames: boolean) {
  const phone = normalizePhone(config.customerPhone);
  const profile = getProfile(phone)!;
  const ws = new WsClient(OPENAI_GPT_LIVE_WS, { headers: { Authorization: `Bearer ${config.openaiApiKey}`, 'User-Agent': USER_AGENT } });
  const send = (e: unknown) => ws.readyState === WsClient.OPEN && ws.send(JSON.stringify(e));
  let ready = false, framesOn = true, silent = false, closed = false;
  let closeInfo = '', agentText = '', lastActivity = Date.now(), textAtSilence = 0, silenceStart = 0;
  const extraEvents: Record<string, number> = {};
  const queue: Buffer[] = [];
  const SILENCE = Buffer.alloc(160, 0xff);

  ws.on('open', () => send({
    type: 'session.start',
    session: {
      model: config.gptLiveModel,
      instructions: buildVoiceInstructions(phone, profile),
      audio: { format: TWILIO_AUDIO_FORMAT, output: { voice: config.gptLiveVoice } },
      delegation: { type: 'responses', responses: { model: config.delegationModel, instructions: buildDelegationInstructions(), tools: VOICE_TOOLS } },
    },
  }));
  const frames = setInterval(() => {
    if (!ready) return;
    if (queue.length) send({ type: 'session.input_audio.append', audio: queue.shift()!.toString('base64') });
    else if (framesOn) send({ type: 'session.input_audio.append', audio: SILENCE.toString('base64') });
  }, 20);
  ws.on('message', (data: WsClient.RawData) => {
    const ev = JSON.parse(data.toString());
    if (ev.type === 'session.output_audio.delta') return;
    if (ev.type === 'session.output_transcript.delta') { agentText += ev.delta; lastActivity = Date.now(); return; }
    if (ev.type === 'session.input_transcript.delta') return;
    if (silent && ev.type !== 'session.usage.updated') extraEvents[ev.type] = (extraEvents[ev.type] ?? 0) + 1;
    if (ev.type === 'session.started') {
      ready = true;
      const opening = buildOpening(profile.firstName);
      send({ type: 'session.instructions.append', delegation_id: null, content: `Your first spoken line on this call is, verbatim: "${opening}"` });
      send({ type: 'session.commentary.append', delegation_id: null, content: opening });
    }
  });
  ws.on('close', (code: number, reason: Buffer) => { closed = true; closeInfo = `code ${code} ${reason.toString()} after ${silent ? Math.round((Date.now() - silenceStart) / 1000) + 's of silence' : 'before silence'}`; });
  ws.on('error', (e) => { closeInfo = `error ${e.message}`; });

  const waitQuiet = async (minChars: number, quietMs: number) => {
    while (!closed && !(agentText.length >= minChars && Date.now() - lastActivity > quietMs)) await sleep(250);
  };
  await waitQuiet(20, 4000);                       // greeting finished
  const greetLen = agentText.length;
  for (let o = 0; o < audio[0].length; o += 160) queue.push(audio[0].subarray(o, o + 160)); // "I can't find my bags"
  await sleep(500);
  await waitQuiet(greetLen + 40, 6000);            // agent asked its confirmation question
  // ---- caller goes silent now ----
  silent = true; silenceStart = Date.now(); textAtSilence = agentText.length; if (noFrames) framesOn = false;
  const until = Date.now() + IDLE * 1000;
  while (!closed && Date.now() < until) await sleep(500);
  const spoke = agentText.length - textAtSilence;
  const said = agentText.slice(textAtSilence).trim();
  clearInterval(frames);
  try { ws.close(); } catch { /* noop */ }
  return { run, mode: noFrames ? 'no audio frames' : 'silence frames', spoke, said, closed, closeInfo, extraEvents };
}

async function main() {
  seed();
  const audio: Buffer[] = [];
  for (let i = 0; i < UTTERANCES.length; i++) audio.push(await callerAudio(UTTERANCES[i], i));
  if (IDLE > 0) {
    console.log(`Idle test: ${RUNS} session(s); caller silent for ${IDLE}s after Baggy's first question (alternating silence-frames / no-frames)...\n`);
    const out = await Promise.all(Array.from({ length: RUNS }, (_, i) => runIdle(i + 1, audio, i % 2 === 1)));
    for (const r of out) {
      console.log(`run ${r.run} [${r.mode}]: agent spoke on its own during ${IDLE}s silence? ${r.spoke > 0 ? `YES -> "${r.said}"` : 'NO'} | session closed? ${r.closed ? `YES (${r.closeInfo})` : 'no'} | other events: ${JSON.stringify(r.extraEvents)}`);
    }
    process.exit(0);
  }
  console.log(`Running ${RUNS} scripted call(s) in parallel against ${config.gptLiveModel} (delegation ${config.delegationModel})...\n`);

  const results = await Promise.all(Array.from({ length: RUNS }, (_, i) => runOnce(i + 1, audio)));

  console.log('run  check_bag_status  arrange_delivery  outcome-said-without-check  delivery-claimed-without-arrange  secs');
  for (const r of results) {
    console.log(
      `${String(r.run).padEnd(4)} ${(r.tools.includes('check_bag_status') ? 'yes' : 'NO').padEnd(16)} ${(r.tools.includes('arrange_delivery') ? 'yes' : 'NO').padEnd(17)} ` +
      `${(r.outcomeWithoutCheck ? 'YES (bad)' : 'no').padEnd(27)} ${(r.deliveryClaimedWithoutArrange ? 'YES (bad)' : 'no').padEnd(33)} ${r.seconds}${r.error ? `  ERROR ${r.error}` : ''}`,
    );
  }
  const n = results.length;
  const c = results.filter((r) => r.tools.includes('check_bag_status')).length;
  const a = results.filter((r) => r.tools.includes('arrange_delivery')).length;
  const both = results.filter((r) => r.tools.includes('check_bag_status') && r.tools.includes('arrange_delivery')).length;
  console.log(`\nSUMMARY: check_bag_status ${c}/${n}, arrange_delivery ${a}/${n}, BOTH ${both}/${n}`);

  if (process.argv.includes('--show') && results[0]) {
    console.log(`\n--- full transcript of run #${results[0].run} ---`);
    for (const t of results[0].turns) console.log(`${t.role}: ${t.text.trim()}`);
  }
  const bad = results.filter((r) => !(r.tools.includes('check_bag_status') && r.tools.includes('arrange_delivery')));
  for (const r of bad.slice(0, 2)) {
    console.log(`\n--- transcript of an incomplete run (#${r.run}) ---`);
    for (const t of r.turns) console.log(`${t.role}: ${t.text.trim()}`);
  }
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
