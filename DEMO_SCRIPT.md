# Demo script — "Baggy" baggage assistant (target 5:50, hard cap 6:00)

Speaking pace used for word counts: ~150 words/minute. **Say the lines in your own words** — the script is a guide.

## Timeline at a glance

| Clock | Segment | Screen | Length |
|---|---|---|---|
| 0:00 – 1:00 | The problem today | Title slide / your face / blank | 60 s |
| 1:00 – 1:25 | Introduce the dashboard | Dashboard (idle) | 25 s |
| 1:25 – 3:25 | **Live call** | Dashboard + your phone | 120 s |
| 3:25 – 4:20 | Hang up → new experience → how the summary was made | Dashboard | 55 s |
| 4:20 – 5:15 | **WhatsApp follow-up** | Phone screen share | 55 s |
| 5:15 – 5:50 | Conclusion / business benefits | Dashboard or title slide | 35 s |
| 5:50 – 6:00 | Buffer | — | 10 s |

**Checkpoints (glance at the clock):** dialling by **1:25** · hung up by **3:25** · on the phone by **4:20** · concluding by **5:15**. If you are more than 15 s behind at any checkpoint, use the cut list at the bottom.

---

## Pre-flight (do all of this BEFORE you hit record)

1. Terminal 1: `ngrok http 8080 --domain <your-static-ngrok-domain>`
2. Terminal 2: `npm run dev` → wait for `FULL mode (voice + WhatsApp) listening`.
3. If you rotated the OpenAI key: `npm run check:openai` → "All required checks passed".
4. Open **http://localhost:8080/dashboard/** at 100% zoom, window ~1440 px wide or more. Top-right pill must say **Connected**.
5. Idle dashboard must show: John + his number in the header; flight **SB 482**, **5 December 2026**, **Sydney (SYD) → San Francisco (SFO)**; bags **SB482-001 / -002**; **Fairmont San Francisco, 9 Mason Street**; **Observations and Summary empty** ("Written by OpenAI when the call ends").
6. **Do one dress rehearsal** (a call + the WhatsApp chat), then click **Reset demo**. Reset clears the transcript, observations, summary AND the WhatsApp thread, so the WhatsApp welcome fires again. Confirm the cards are empty again.
7. Phone: open the WhatsApp chat with the demo number and **clear the old chat** so rehearsal messages don't show. Set up the screen mirror/share and test the switch to it. Turn on Do Not Disturb on phone and laptop.
8. Decide how call audio gets into the recording (speakerphone near the mic, or an audio route you've tested). **While you narrate, hit the phone's Mute button**, and unmute before you answer Baggy — otherwise Baggy hears you and may answer you.
9. Privacy: the dashboard header and the WhatsApp screen show your **real mobile number**. Blur it or use a demo SIM if you will publish this.

---

## 0:00 – 1:00 · The problem today (~125 words)

**On screen:** title slide or your face. **Tone:** relatable, a little weary.

> You've just landed after a long flight, and your bag isn't on the carousel. So you join a long line at the baggage counter — tired, standing, waiting. At the front you get a form that asks for things the airline already knows: your flight, your booking, your bag tag, your hotel.
>
> Later you call to follow up, and you hit a deeply nested IVR — press one, press two, press three — that feels designed to keep you away from an agent. Call again, and nobody knows what you said last time. You repeat everything from scratch, even on the same channel. Switch channels, and you start over completely.
>
> That's the experience today. Let me show you what it could look like instead.

---

## 1:00 – 1:25 · Introduce the dashboard (~60 words)

**On screen:** switch to the dashboard (idle). **Cursor:** touch each area as you name it.

> This is the live view of an AI baggage agent for our airline, SB Airlines. Top: the customer, John, and his number. Middle: the live transcript. Right: John's profile from the airline's systems — and these two empty cards, observations and summary, which will fill in by themselves when the call ends.
>
> I'm John. I've just landed, and my bags haven't arrived. Let me call.

**Do:** dial the number from your phone.

---

## 1:25 – 3:25 · Live call (≈2:00)

**Pausing to narrate is safe.** Tested directly against GPT-Live: with the caller silent for 60 s after a question, Baggy never spoke up on its own ("are you still there?"), never ended the call, and nothing else fired — both with silence audio and with no audio at all. Our own code has no idle timer. (Tested outside Twilio/a real phone mute, so do one muted pause in your dress rehearsal.)

**Golden rule: do NOT talk over Baggy.** Use the cursor to point silently while it speaks; say your callouts only in the gaps (and while you've muted the phone). Keep callouts under ~8 seconds. If you interrupt, GPT-Live will stop mid-sentence and the flow can wobble.

| # | What happens | You say on the call | Callout (in the gap, phone muted) | Point at |
|---|---|---|---|---|
| 1 | You dial. A **`lookup_profile`** row appears *before* the greeting. Baggy: "Hi John, this is Baggy, the baggage-claim assistant here at SB Airlines. How can I help you today?" | — | "It greeted me by name — it found my profile from my phone number before saying a word." | Header; `lookup_profile` row |
| 2 | — | "Hi, I just landed and my bags haven't arrived." | — | — |
| 3 | Baggy apologises, then **reads back** flight SB 482, 5 December 2026, Sydney to San Francisco, and both bag tags, and asks if that's right. | — (stay quiet, listen) | "It isn't asking me for any of this — it's confirming what the airline already has." | Flight & bags card (silently, while it speaks) |
| 4 | — | "Yes, that's correct." | — | — |
| 5 | Baggy: "Let me check on those bags." A **`check_bag_status`** row spins for ~2.5 s, then ticks. Baggy: both bags were delayed by a missed transfer and are safe at the transit location; offers delivery. | — | *During the 2.5 s spin:* "That's a live tool call — it's looking up where my bags are." | `check_bag_status` row |
| 6 | — | "Yes please, arrange the delivery." | — | — |
| 7 | Baggy confirms the hotel: Fairmont San Francisco, 9 Mason Street. | — | "Again — it already knows where I'm staying; it just wants a yes." | Delivery destination card |
| 8 | — | "Yes, that's right." | — | — |
| 9 | Baggy: "I'm arranging that now." An **`arrange_delivery`** row ticks (~1.5 s). Baggy confirms delivery is arranged, asks if there's anything else. | — | "Delivery arranged — by the agent, in the same call." | `arrange_delivery` row |
| 10 | — | "No, that's everything. Thank you!" | — | — |
| 11 | Baggy says goodbye. | — | — | — |

**Safe phrases:** answer confirmations with a plain "Yes" / "That's right". A "no" to the hotel question makes Baggy (correctly) not arrange delivery — if that happens, just say "Actually, yes, that's the right hotel."

**Do:** after Baggy says goodbye, **hang up** (and unmute your narration mic path).

---

## 3:25 – 4:20 · Hang up → the new experience → how the summary was made (55 s)

**On screen:** dashboard. Right after you hang up the pill flips to **Ended**, and both cards show **"Generating with OpenAI…"** for ~4 seconds, then fill in.

**3:25 – 3:30 (5 s):**
> Watch the right panel.

**3:30 – 3:58 (~28 s, ~70 words) — the new experience** (the cards fill in while you speak):
> Compare that with where we started. John didn't stand in a line. He called, with no IVR maze. He talked to an agent powered by GPT-Live — OpenAI's speech-to-speech model. It pulled everything it needed from the airline's systems, so it never asked him to repeat anything — only to confirm. It found where his bags were, and it arranged the delivery, all in one call.

**3:58 – 4:20 (~22 s, ~55 words) — how the summary was generated** (point at Observations, then Summary):
> And look at this. When John hung up, the full transcript — including those tool calls — was sent to the OpenAI Responses API with one instruction: pull out the key observations and write a short summary. The result was saved straight to his profile. No agent typing up call notes, no after-call work.

---

## 4:20 – 5:15 · WhatsApp follow-up (55 s)

**On screen:** switch to the phone screen share (rehearse the switch — it must take ≤ 3 s).

**4:20 – 4:25 (5 s):**
> Now John follows up — on a different channel. WhatsApp, same number.

**Do:** type **"Hi"** and send. *(Reply takes about 2–3 s.)*

**Baggy's welcome (expect):** greets John, says you called earlier about your two delayed bags, states **flight SB 482, 5 December 2026, Sydney to San Francisco**, that delivery was arranged to the Fairmont San Francisco, and asks how it can help.

**4:35 – 4:50 (~15 s, ~35 words):**
> I only said "Hi". It already knows who I am, the flight, and that I called earlier to arrange delivery. That context came from the summary we just saw. John repeats nothing.

**Do:** type **"I haven't received my bags yet."** and send.

**Expect, in order (≈ 6–10 s total):** "Let me look up where your delivery driver is..." → ~2 s pause → a message with the driver's number → a **live location pin** → a short closing line. *(The text and the pin can arrive in either order — don't say "above" or "below".)*

**4:55 – 5:15 (~20 s, ~45 words) — while it runs, then tap the pin to show the map for 2–3 s:**
> It looked up the delivery driver, and now it's sent me their number and their live location. I can see exactly where my bags are heading — without calling anyone, and without explaining anything again.

---

## 5:15 – 5:50 · Conclusion (35 s, ~85 words)

**On screen:** back to the dashboard (or your closing slide).

> For the customer: no line, no forms, no IVR maze, no repeating themselves — on whichever channel they choose. That's a genuinely better experience.
>
> For the airline: contact-centre efficiency — AI handles the routine, so you spend less per contact, and human agents are free for the complex, high-empathy cases. Handle times drop because the context is already there. And ultimately, customers who feel looked after choose that airline again — that's loyalty, and that's revenue. Thank you.

---

## If you're running long — cut in this order

1. Cut the hotel callout (row 7) and the "Delivery arranged" callout (row 9) — **saves ~8 s**.
2. Shorten the problem statement to the first paragraph + the closing line — **saves ~20 s**.
3. Skip the dashboard intro's per-area tour; say only "live transcript left, customer profile right" — **saves ~10 s**.
4. Trim the conclusion to customer + three benefits — **saves ~10 s**.

## If something goes wrong

- **Baggy doesn't answer / odd behaviour:** hang up, click **Reset demo**, redial. Keep recording and trim later.
- **A tool row doesn't appear:** carry on — the conversation still works; mention the other rows.
- **No summary after hang-up:** wait ~10 s; if it never appears, check the terminal for `[summary]` errors. Don't switch to WhatsApp until the summary is on screen, because the welcome message uses it.
- **WhatsApp reply is slow:** fill with: "…it's checking the delivery system." Replies are normally 2–3 s (welcome) and 6–10 s (delivery status).

## Notes on what you can claim

- The airline "systems" (profile lookup, bag status, delivery arrangement, driver tracking) are **simulated for this demo**. A one-liner such as "the airline backends are simulated here" keeps the demo honest.
- The benefit statements are deliberately **qualitative — no statistics**. Add figures only if you have sourced ones.
- Accurate technical statements you can make: GPT-Live is OpenAI's **speech-to-speech** model (the agent hears and speaks directly); the WhatsApp agent and the post-call summary use the **OpenAI Responses API**; the profile carries context across channels.
