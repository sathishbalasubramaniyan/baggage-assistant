/**
 * WhatsApp leg: wires TAC's global onMessageReady to an OpenAI Responses-API
 * agent. TAC captures inbound WhatsApp via Conversation Orchestrator (passive
 * capture) and delivers it here; we run the tool-calling loop and return text,
 * which TAC sends back on the same WhatsApp thread.
 *
 * Twilio memory is OFF (memoryMode: 'never' on the channel) — continuity comes
 * entirely from our in-memory store (observations/summaries from the voice call).
 */
import type { TAC, WhatsAppChannel } from 'twilio-agent-connect';
import { config } from '../config.js';
import { getProfile, normalizePhone } from '../store.js';
import { runResponsesWithTools, type ResponsesInputItem } from '../openai.js';
import { buildWhatsAppSystemPrompt } from './prompts.js';
import { live } from '../live/hub.js';
import { WHATSAPP_TOOLS, makeWhatsAppHandlers } from './tools.js';

// Running Responses input list per conversation (preserves continuity).
const conversations = new Map<string, ResponsesInputItem[]>();

export function registerWhatsApp(tac: TAC, channelRef: WhatsAppChannel): void {
  // "Reset demo" (dashboard) must also forget the WhatsApp thread, otherwise a
  // repeat run in the same Orchestrator conversation would skip the welcome.
  live.onReset(() => conversations.clear());

  tac.onMessageReady(async (params: any): Promise<string | null> => {
    const { conversationId, message, author, session, channel } = params;

    // Only handle WhatsApp here (defensive — this is a WhatsApp-only demo).
    if (channel && channel !== 'whatsapp') return null;

    const phone = normalizePhone(author ?? session?.authorInfo?.address);
    if (!phone) {
      console.warn('[whatsapp] could not determine customer phone from message');
      return "Sorry, I couldn't identify your account just now.";
    }

    const profile = getProfile(phone);
    const inputs = conversations.get(conversationId) ?? [];
    const isFirstTurn = inputs.length === 0;
    const systemPrompt = buildWhatsAppSystemPrompt(phone, profile, isFirstTurn);
    inputs.push({ role: 'user', content: message });

    console.log(`[whatsapp] ${phone}: "${message}"`);

    let reply: string;
    try {
      reply = await runResponsesWithTools({
        model: config.whatsappModel,
        instructions: systemPrompt,
        inputs,
        tools: WHATSAPP_TOOLS,
        handlers: makeWhatsAppHandlers(phone, (text) => channelRef.sendResponse(session, text)),
      });
    } catch (err) {
      console.error('[whatsapp] agent error:', err);
      reply = "Sorry, I hit a snag on my end. Could you say that again?";
    }

    conversations.set(conversationId, inputs);
    console.log(`[whatsapp] -> "${reply}"`);
    return reply;
  });
}
