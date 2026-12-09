# SB Airlines — "Baggy" Baggage Assistant (demo)

A cross-channel AI baggage assistant for the fictitious **SB Airlines**:

1. **Voice** — a passenger calls a Twilio number and talks to a GPT-Live-1
   speech-to-speech agent ("Baggy") that looks up their profile, confirms flight
   and bag details, "locates" the delayed bags, and arranges delivery. At the end
   of the call the agent generates observations + summaries and stores them.
2. **WhatsApp** — the same passenger later messages the number. Via Twilio Agent
   Connect (TAC) + Conversation Orchestrator passive capture, an OpenAI
   Responses-API agent picks up **where the call left off** (cross-channel
   continuity), checks delivery status, and sends the driver's number + a live
   location pin.

Continuity is carried by our **own in-memory store** (keyed by the customer's
phone number) — not Twilio Conversation Memory/Intelligence.

## Architecture

- **Voice leg:** raw Fastify WebSocket bridge, Twilio Media Streams `<Connect><Stream>`
  ⇄ `wss://api.openai.com/v1/live/sessions` (`gpt-live-1`, Responses delegation
  `gpt-5.6-terra`). No TAC. See `src/voice/`.
- **WhatsApp leg:** `twilio-agent-connect` (TAC) + Conversation Orchestrator
  passive capture → OpenAI Responses API. `memoryMode: 'never'`. See `src/whatsapp/`.
- **One Fastify app, one port** (so one ngrok tunnel serves everything):
  `/incoming-call`, `/media-stream` (voice) and `/webhook` (TAC). See `src/server.ts`.

## Prerequisites

- Node.js ≥ 22.13
- OpenAI API key with `gpt-live-1` + `gpt-5.6-terra` access
- A Twilio account, a voice-capable number that is **also a registered WhatsApp sender**
- ngrok (free plan is fine — 1 static domain, WebSockets supported)

## Setup

```bash
npm install
cp .env.example .env
# fill in OPENAI_API_KEY, Twilio creds, numbers, CUSTOMER_PHONE, and your ngrok domain
```

Start your tunnel, pinned to your free static domain:

```bash
ngrok http 8080 --domain your-name.ngrok-free.app
```

### Test the voice leg first (no Twilio account changes needed)

```bash
npm run voice-only
# set the number's Voice webhook to https://your-name.ngrok-free.app/incoming-call, then call it
```

### Full setup (voice + WhatsApp)

```bash
# 1. Detach the number from prior demos (dry-run first!)
npm run twilio:detach
npm run twilio:detach -- --apply --reset-webhooks

# 2. Create memory store + Orchestrator config + location template + voice webhook
npm run twilio:setup
#    -> paste the printed IDs into .env

# 3. Run everything
npm run dev
```

## OpenAI key check

After changing `OPENAI_API_KEY` in `.env`, run `npm run check:openai`. It makes the same two
calls the app makes (a Responses call with function tools, and a GPT-Live session start with
Responses delegation) and tells you if the key can run the demo.

## Voice reliability probe

`npm run probe:voice -- --runs=6` plays N simulated callers in parallel (TTS audio, adaptive replies)
into GPT-Live using the bridge's exact session config and tool code, and reports how often
`check_bag_status` and `arrange_delivery` actually fire, and whether the agent stated an outcome
without calling a tool. Add `--show` for a sample transcript or `--trace` for a raw event timeline. `--idle=60` instead tests silence handling: the caller goes quiet for 60 s after Baggy's first question and it reports whether the agent speaks up or the session closes.
Costs roughly 2 minutes of live voice per run, and needs `ffmpeg`. Re-run it after ANY change to
`src/voice/prompts.ts`.

## Live dashboard (for recording the demo)

A real-time view of the call: customer name + phone in the header, the live
transcript (with tool-call rows) in the middle, and the customer profile on the
right. When the caller hangs up, the profile's **observations** and **summary**
show a "Generating…" state and then fill in live.

- Open **http://localhost:8080/dashboard/** (or `https://<your-ngrok-domain>/dashboard/`).
- It rides the same Fastify app and port as the voice bridge — a `/ws/dashboard`
  WebSocket, separate from Twilio's `/media-stream` — so the one free ngrok tunnel
  covers everything. For a local recording you don't need the tunnel for the page.
- **Reset demo** (header button) clears the transcript and the observations/summary
  for the next run. It is disabled during a live call.

The UI is a Next.js static export in `ui/`, served by the backend:

```bash
npm run ui:install   # once
npm run ui:build     # rebuilds ui/out (needed after any UI change)
npm run ui:dev       # optional: hot-reload at http://localhost:3000/dashboard/ against the backend on :8080
```

**Rehearse without phoning in:** start with `ENABLE_SIMULATOR=true npm run dev`, open
the dashboard, then `curl -X POST localhost:8080/dev/simulate-call`. It replays a
scripted call (canned summary, no OpenAI usage). It writes into the in-memory store,
so press **Reset demo** afterwards before the real run. Set `LOG_EVENTS=true` to log
GPT-Live event names if the live transcript ever looks wrong.

## Demo run

1. Call the number → talk to Baggy about your missing bags → it confirms details,
   "locates" them, arranges delivery, says goodbye.
2. WhatsApp the number → Baggy references the earlier call, checks delivery status,
   and sends the driver's number + live location.

Between runs, the in-memory store is reseeded on restart (observations/summaries
cleared), so you can repeat the identical demo.

## Project layout

```
src/
  config.ts            env + constants
  store.ts             in-memory profile store (seed/reset)
  openai.ts            Responses API client + tool loop + summarizer
  twilio.ts            shared Twilio REST client
  voice/               raw GPT-Live media-stream bridge, prompts, summary
  whatsapp/            TAC Responses-API agent, prompts, tools
  live/                dashboard hub (WS events + state), routes, call simulator
  server.ts            one Fastify app (voice routes + dashboard + TAC)
  index.ts             entry
ui/                    Next.js static export for the live dashboard (served at /dashboard)
scripts/
  twilio-detach.ts     detach number from prior configs (dry-run by default)
  twilio-setup.ts      create store/config/content + set voice webhook
```
