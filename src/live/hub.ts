/**
 * Live dashboard hub.
 *
 * Holds the in-memory state of the current (single) demo call and fans typed
 * JSON events out to every connected dashboard browser over /ws/dashboard.
 * This is deliberately NOT the Twilio Media Stream socket: that socket is owned
 * by Twilio and carries audio. The bridge *publishes* into this hub instead.
 *
 * Event contract (server -> browser):
 *   init               full snapshot (on connect and after a reset)
 *   call_started       { phone, startedAt, profile }
 *   entry              upsert one transcript row by id (caller / agent / tool)
 *   call_ended         { endedAt }
 *   summary_generating observations/summary are being generated
 *   profile_updated    { profile }  (observations + summaries filled in)
 *
 * Browser -> server:
 *   { type: 'reset' }  clear transcript + observations/summaries (not mid-call)
 *
 * The profile is always read live from the in-memory store, so what the UI
 * shows is exactly what the WhatsApp agent will see later.
 */
import type { WebSocket } from 'ws';
import { config } from '../config.js';
import { getProfile, normalizePhone, resetObservations, type Profile } from '../store.js';

export type EntryRole = 'caller' | 'agent' | 'tool';

export interface LiveEntry {
  id: string;
  role: EntryRole;
  text: string;
  timestamp: string;
  channel: 'voice';
  toolName?: string;
  status?: 'running' | 'done';
}

export type CallStatus = 'idle' | 'active' | 'ended';
export type SummaryState = 'idle' | 'generating' | 'done';

export interface LiveSnapshot {
  line: string;
  phone: string;
  status: CallStatus;
  startedAt?: string;
  endedAt?: string;
  transcript: LiveEntry[];
  profile: Profile | null;
  summaryState: SummaryState;
}

const OPEN = 1; // ws WebSocket.OPEN

class LiveHub {
  private clients = new Set<WebSocket>();
  private status: CallStatus = 'idle';
  private phone = '';
  private startedAt: string | undefined;
  private endedAt: string | undefined;
  private transcript: LiveEntry[] = [];
  private summaryState: SummaryState = 'idle';
  private callSid: string | null = null;
  private opening: string | null = null;
  private seq = 0;
  private resetHooks: Array<() => void> = [];

  /** Let other subsystems (e.g. the WhatsApp agent) clear their state on "Reset demo". */
  onReset(cb: () => void): void {
    this.resetHooks.push(cb);
  }

  // ---- snapshot / transport -------------------------------------------------

  private profileFor(phone: string): Profile | null {
    const p = getProfile(phone);
    return p ? { ...p } : null;
  }

  snapshot(): LiveSnapshot {
    // Idle shows the seeded customer so viewers see the empty profile pre-call.
    const phone = this.status === 'idle' ? normalizePhone(config.customerPhone) : this.phone;
    return {
      line: config.twilioPhoneNumber,
      phone,
      status: this.status,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      transcript: this.transcript.map((e) => ({ ...e })),
      profile: this.profileFor(phone),
      summaryState: this.summaryState,
    };
  }

  private broadcast(event: object): void {
    const data = JSON.stringify(event);
    for (const c of this.clients) {
      if (c.readyState === OPEN) c.send(data);
    }
  }

  attach(socket: WebSocket): void {
    this.clients.add(socket);
    socket.send(JSON.stringify({ type: 'init', snapshot: this.snapshot() }));

    socket.on('message', (raw: Buffer) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg?.type === 'reset') this.reset();
      } catch { /* ignore malformed */ }
    });
    socket.on('close', () => this.clients.delete(socket));
    socket.on('error', () => this.clients.delete(socket));
  }

  // ---- call lifecycle -------------------------------------------------------

  beginCall(callSid: string | null, from: string): void {
    this.callSid = callSid;
    this.status = 'active';
    this.phone = normalizePhone(from);
    this.startedAt = new Date().toISOString();
    this.endedAt = undefined;
    this.transcript = [];
    this.summaryState = 'idle';
    this.opening = null;
    this.broadcast({
      type: 'call_started',
      phone: this.phone,
      startedAt: this.startedAt,
      profile: this.profileFor(this.phone),
    });
  }

  /** The greeting we told the model to speak; used only as a safety net. */
  setOpening(text: string): void {
    this.opening = text;
  }

  endCall(callSid: string | null): void {
    if (this.status !== 'active') return;
    if (callSid && this.callSid && callSid !== this.callSid) return;
    this.status = 'ended';
    this.endedAt = new Date().toISOString();
    this.broadcast({ type: 'call_ended', endedAt: this.endedAt });
  }

  summaryGenerating(): void {
    this.summaryState = 'generating';
    this.broadcast({ type: 'summary_generating' });
  }

  summaryDone(): void {
    this.summaryState = 'done';
    this.broadcast({ type: 'profile_updated', profile: this.profileFor(this.phone) });
  }

  // ---- transcript -----------------------------------------------------------

  private pushEntry(entry: LiveEntry): LiveEntry {
    this.transcript.push(entry);
    this.broadcast({ type: 'entry', entry });
    return entry;
  }

  /** Safety net: if the model's greeting never produced transcript deltas. */
  private seedOpeningIfMissing(): void {
    if (this.opening && !this.transcript.some((e) => e.role === 'agent')) {
      this.pushEntry({
        id: `e${++this.seq}`,
        role: 'agent',
        text: this.opening,
        timestamp: new Date().toISOString(),
        channel: 'voice',
      });
    }
  }

  /**
   * Accumulate a transcript delta. Like TAC's GPT-Live provider, a new turn
   * starts whenever the speaker changes (or a tool row intervenes).
   */
  appendDelta(role: 'caller' | 'agent', delta: string): void {
    if (this.status !== 'active' || !delta) return;
    if (role === 'caller') this.seedOpeningIfMissing();

    const last = this.transcript[this.transcript.length - 1];
    if (last && last.role === role) {
      last.text += delta;
      this.broadcast({ type: 'entry', entry: last });
    } else {
      // A whitespace-only opening delta must not create an empty bubble.
      const text = delta.trimStart();
      if (!text) return;
      this.pushEntry({
        id: `e${++this.seq}`,
        role,
        text,
        timestamp: new Date().toISOString(),
        channel: 'voice',
      });
    }
  }

  toolStart(toolName: string): string {
    this.seedOpeningIfMissing();
    return this.pushEntry({
      id: `e${++this.seq}`,
      role: 'tool',
      toolName,
      text: `${toolName}…`,
      status: 'running',
      timestamp: new Date().toISOString(),
      channel: 'voice',
    }).id;
  }

  toolDone(id: string, text: string): void {
    const e = this.transcript.find((x) => x.id === id);
    if (!e) return;
    e.text = text;
    e.status = 'done';
    this.broadcast({ type: 'entry', entry: e });
  }

  /** Plain-text transcript for the end-of-call summarizer. */
  transcriptText(): string {
    return this.transcript
      .map((e) => {
        if (e.role === 'caller') return `Caller: ${e.text.trim()}`;
        if (e.role === 'agent') return `Baggy: ${e.text.trim()}`;
        return `[tool] ${e.toolName ?? 'tool'}: ${e.text}`;
      })
      .join('\n');
  }

  // ---- reset ---------------------------------------------------------------

  reset(): void {
    if (this.status === 'active') return; // never wipe a live call
    resetObservations();
    for (const cb of this.resetHooks) cb();
    this.status = 'idle';
    this.phone = '';
    this.startedAt = undefined;
    this.endedAt = undefined;
    this.transcript = [];
    this.summaryState = 'idle';
    this.callSid = null;
    this.opening = null;
    this.broadcast({ type: 'init', snapshot: this.snapshot() });
  }
}

export const live = new LiveHub();
