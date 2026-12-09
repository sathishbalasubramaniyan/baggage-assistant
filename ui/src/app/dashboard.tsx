"use client";

import { useEffect, useRef, useState } from "react";
import type { Entry, Profile, ServerEvent, Snapshot } from "../lib/types";

const EMPTY: Snapshot = {
  line: "",
  phone: "",
  status: "idle",
  transcript: [],
  profile: null,
  summaryState: "idle",
};

// ---------------------------------------------------------------- helpers ---

function backendWsUrl(): string {
  const base = process.env.NEXT_PUBLIC_BACKEND_URL || window.location.origin;
  return base.replace(/^http/, "ws") + "/ws/dashboard";
}

function fmtTime(iso?: string) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "";
  }
}

function fmtPhone(p: string) {
  const d = p.replace(/[^\d]/g, "");
  if (p.startsWith("+") && d.length === 11) return `+${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  return p;
}

function fmtDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function applyEvent(prev: Snapshot, ev: ServerEvent): Snapshot {
  switch (ev.type) {
    case "init":
      return ev.snapshot;
    case "call_started":
      return {
        ...prev,
        status: "active",
        phone: ev.phone,
        startedAt: ev.startedAt,
        endedAt: undefined,
        transcript: [],
        profile: ev.profile,
        summaryState: "idle",
      };
    case "entry": {
      const i = prev.transcript.findIndex((e) => e.id === ev.entry.id);
      const transcript = i >= 0
        ? prev.transcript.map((e, k) => (k === i ? ev.entry : e))
        : [...prev.transcript, ev.entry];
      return { ...prev, transcript };
    }
    case "call_ended":
      return { ...prev, status: "ended", endedAt: ev.endedAt };
    case "summary_generating":
      return { ...prev, summaryState: "generating" };
    case "profile_updated":
      return { ...prev, profile: ev.profile, summaryState: "done" };
    default:
      return prev;
  }
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** True for a moment after `value` changes to a new non-empty value. */
function useChangeFlash(value: string | undefined, ms = 1800) {
  const prev = useRef(value);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    const changed = prev.current !== undefined && value !== prev.current && !!value;
    prev.current = value;
    if (!changed) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return flash;
}

// ------------------------------------------------------------- components ---

function PlaneMark() {
  return (
    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-violet-900/40">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" />
      </svg>
    </div>
  );
}

function Field({ label, value, mono = false }: { label: string; value?: string; mono?: boolean }) {
  const flash = useChangeFlash(value);
  return (
    <div className={`rounded-lg px-2 py-1 ${flash ? "animate-flash" : ""}`}>
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-0.5 text-sm text-slate-100 ${mono ? "font-mono" : ""}`}>{value || "—"}</p>
    </div>
  );
}

function Card({ title, children, tint }: { title: string; children: React.ReactNode; tint?: string }) {
  return (
    <div className={`rounded-2xl border p-4 ${tint ?? "border-slate-800 bg-slate-900/50"}`}>
      <h3 className="mb-2 px-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{title}</h3>
      {children}
    </div>
  );
}

function Bullets({ text }: { text: string }) {
  let items = text.split(/\n+/).map((s) => s.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean);
  if (items.length === 1) items = items[0].split(/(?<=[.!?])\s+/).filter(Boolean);
  return (
    <ul className="space-y-1.5 text-sm leading-relaxed text-slate-100">
      {items.map((t, i) => (
        <li key={i} className="flex gap-2">
          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-400" />
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

/** Observations / summary card: placeholder -> shimmer -> animated reveal. */
function InsightCard({
  title,
  text,
  state,
  asBullets,
}: {
  title: string;
  text: string;
  state: Snapshot["summaryState"];
  asBullets?: boolean;
}) {
  const flash = useChangeFlash(text);
  return (
    <Card title={title} tint={`border-violet-500/30 bg-violet-500/5 ${flash ? "animate-flash" : ""}`}>
      <div className="px-2">
        {state === "generating" ? (
          <div className="space-y-2.5" aria-label="generating">
            <div className="flex items-center gap-2 text-xs text-violet-300">
              <span className="h-2 w-2 animate-pulse rounded-full bg-violet-400" />
              Generating with OpenAI…
            </div>
            <div className="skeleton h-3 w-full rounded" />
            <div className="skeleton h-3 w-11/12 rounded" />
            <div className="skeleton h-3 w-4/5 rounded" />
          </div>
        ) : text ? (
          <div key={text} className="animate-reveal">
            {asBullets ? <Bullets text={text} /> : <p className="text-sm leading-relaxed text-slate-100">{text}</p>}
          </div>
        ) : state === "done" ? (
          <p className="text-sm text-slate-500">No {title.toLowerCase()} generated.</p>
        ) : (
          <p className="text-sm italic text-slate-500">Written by OpenAI when the call ends.</p>
        )}
      </div>
    </Card>
  );
}

function TranscriptRow({ e, caller, isLast, live }: { e: Entry; caller: string; isLast: boolean; live: boolean }) {
  if (e.role === "tool") {
    const running = e.status === "running";
    return (
      <div className="animate-rise flex justify-center">
        <div className="flex max-w-[90%] items-center gap-2 rounded-full border border-slate-700 bg-slate-900/70 px-3 py-1.5 font-mono text-xs text-slate-300">
          {running ? (
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-amber-300 border-t-transparent" />
          ) : (
            <span className="text-emerald-400">✓</span>
          )}
          <span className="text-amber-300">{e.toolName}</span>
          <span className="text-slate-400">{running ? "running…" : `→ ${e.text}`}</span>
        </div>
      </div>
    );
  }

  const isCaller = e.role === "caller";
  return (
    <div className={`animate-rise flex ${isCaller ? "justify-start" : "justify-end"}`}>
      <div className={`flex max-w-[78%] flex-col gap-1 ${isCaller ? "items-start" : "items-end"}`}>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span className="font-medium">{isCaller ? caller : "Baggy"}</span>
          <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-medium text-violet-200 ring-1 ring-violet-400/40">Voice</span>
          <span>{fmtTime(e.timestamp)}</span>
        </div>
        <div
          className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed shadow ${
            isCaller ? "rounded-tl-sm bg-slate-800 text-slate-100" : "rounded-tr-sm bg-indigo-600 text-white"
          }`}
        >
          {e.text}
          {live && isLast && <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-white/70 align-middle" />}
        </div>
      </div>
    </div>
  );
}

// -------------------------------------------------------------- dashboard ---

export function Dashboard() {
  const [snap, setSnap] = useState<Snapshot>(EMPTY);
  const [connected, setConnected] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | undefined>();
  const wsRef = useRef<WebSocket | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const insightsRef = useRef<HTMLDivElement | null>(null);

  const active = snap.status === "active";
  const now = useNow(active);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const ws = new WebSocket(backendWsUrl());
      wsRef.current = ws;
      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(connect, 2000);
      };
      ws.onerror = () => ws.close();
      ws.onmessage = (m) => {
        let ev: ServerEvent;
        try {
          ev = JSON.parse(m.data);
        } catch {
          return;
        }
        if (ev.type === "profile_updated") setUpdatedAt(new Date().toISOString());
        setSnap((prev) => applyEvent(prev, ev));
      };
    };

    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      wsRef.current?.close();
    };
  }, []);

  const last = snap.transcript[snap.transcript.length - 1];
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [snap.transcript.length, last?.text, snap.summaryState]);

  const reset = () => wsRef.current?.send(JSON.stringify({ type: "reset" }));

  const p: Profile | null = snap.profile;

  // Keep the right panel framed for the recording: back to the top when a call
  // starts, and down onto the observations/summary when they generate and land.
  useEffect(() => {
    if (snap.status === "active") asideRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [snap.status]);
  useEffect(() => {
    if (snap.summaryState === "idle") return;
    insightsRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [snap.summaryState, p?.observations, p?.summaries]);
  const customerName = p?.firstName ?? (snap.phone ? "Unknown caller" : "—");
  const durationMs = snap.startedAt ? (snap.endedAt ? Date.parse(snap.endedAt) : now) - Date.parse(snap.startedAt) : 0;

  const callPill =
    snap.status === "active"
      ? { label: `Live · ${fmtDuration(durationMs)}`, cls: "bg-emerald-500/15 text-emerald-300", dot: "bg-emerald-400 animate-pulse" }
      : snap.status === "ended"
        ? { label: `Ended · ${fmtDuration(durationMs)}`, cls: "bg-slate-700 text-slate-300", dot: "bg-slate-400" }
        : { label: "Waiting for call", cls: "bg-slate-800 text-slate-400", dot: "bg-slate-500" };

  return (
    <div className="flex h-screen flex-col bg-[#0b1120] text-slate-100">
      {/* Header */}
      <header className="flex items-center justify-between gap-6 border-b border-slate-800 px-6 py-4">
        <div className="flex min-w-0 items-center gap-5">
          <div className="flex items-center gap-3">
            <PlaneMark />
            <div>
              <h1 className="text-lg font-semibold leading-tight">SB Airlines</h1>
              <p className="text-xs text-slate-400">Baggage assistant · live call monitor</p>
            </div>
          </div>
          <div className="h-10 w-px bg-slate-800" />
          <div className="min-w-0">
            <p className="text-xs text-slate-400">Customer</p>
            <p className="truncate text-base font-semibold text-slate-50">
              {customerName}
              {snap.phone && <span className="ml-3 font-mono text-sm font-normal text-slate-300">{fmtPhone(snap.phone)}</span>}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-4">
          {snap.line && (
            <div className="hidden text-right sm:block">
              <p className="text-xs text-slate-400">Baggage line</p>
              <p className="font-mono text-sm text-slate-200">{fmtPhone(snap.line)}</p>
            </div>
          )}
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${
              connected ? "bg-emerald-500/15 text-emerald-300" : "bg-red-500/15 text-red-300"
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-400" : "bg-red-400 animate-pulse"}`} />
            {connected ? "Connected" : "Reconnecting"}
          </span>
          <button
            onClick={reset}
            disabled={active || !connected}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
            title={active ? "Disabled during a live call" : "Clear transcript, observations and summary"}
          >
            Reset demo
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="flex min-h-0 flex-1">
        {/* Middle: live transcript */}
        <section className="flex min-w-0 flex-1 flex-col border-r border-slate-800">
          <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-6 py-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Live transcript</h2>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-slate-800 bg-slate-900/40 px-6 py-2.5 text-sm">
            <span className="flex items-center gap-1.5 text-slate-400">
              Channel:
              <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-xs font-medium text-violet-200 ring-1 ring-violet-400/40">Voice</span>
            </span>
            <span className="text-slate-400">
              Model: <span className="font-medium text-slate-200">GPT-Live-1</span>
            </span>
            <span className={`ml-auto inline-flex items-center gap-2 rounded-full px-2.5 py-0.5 text-xs ${callPill.cls}`}>
              <span className={`h-2 w-2 rounded-full ${callPill.dot}`} />
              {callPill.label}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {snap.transcript.length === 0 ? (
              <div className="flex h-full items-center justify-center text-center text-slate-500">
                <div>
                  <p className="text-sm">Waiting for a call{snap.line ? ` to ${fmtPhone(snap.line)}` : ""}…</p>
                  <p className="mt-1 text-xs">The conversation appears here word-by-word as it happens.</p>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {snap.transcript.map((e, i) =>
                  e.role !== "tool" && !e.text.trim() ? null : (
                    <TranscriptRow
                      key={e.id}
                      e={e}
                      caller={p?.firstName ?? "Caller"}
                      isLast={i === snap.transcript.length - 1}
                      live={active}
                    />
                  ),
                )}
                <div ref={bottomRef} />
              </div>
            )}
          </div>
        </section>

        {/* Right: customer profile (in-memory store) */}
        <aside ref={asideRef} className="flex w-[360px] shrink-0 flex-col gap-4 overflow-y-auto p-6 lg:w-[420px]">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Customer profile</h2>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-400">
              In-memory store
            </span>
          </div>

          {!p ? (
            <div className="rounded-2xl border border-dashed border-slate-700 p-5 text-sm text-slate-500">
              No profile found for this number.
            </div>
          ) : (
            <>
              <Card title="Flight & bags">
                <div className="grid grid-cols-2 gap-x-2">
                  <Field label="Flight" value={p.flightNumber} mono />
                  <Field label="Date" value={p.flightDate} />
                  <Field label="Origin" value={p.flightOrigin} />
                  <Field label="Destination" value={p.flightDestination} />
                  <Field label="Bag tag 1" value={p.bagTag1} mono />
                  <Field label="Bag tag 2" value={p.bagTag2} mono />
                </div>
              </Card>

              <Card title="Delivery destination">
                <Field label="Hotel" value={p.destinationHotel} />
                <Field label="Address" value={p.destinationAddress} />
              </Card>

              <div ref={insightsRef} className="flex flex-col gap-4">
                <InsightCard title="Observations" text={p.observations} state={snap.summaryState} asBullets />
                <InsightCard title="Summary" text={p.summaries} state={snap.summaryState} />
                {updatedAt && (
                  <p className="px-2 text-xs text-slate-500">Profile updated {fmtTime(updatedAt)} · written by OpenAI</p>
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
