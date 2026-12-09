// Mirrors the event contract in the backend's src/live/hub.ts.

export type EntryRole = "caller" | "agent" | "tool";

export interface Entry {
  id: string;
  role: EntryRole;
  text: string;
  timestamp: string;
  channel: "voice";
  toolName?: string;
  status?: "running" | "done";
}

export interface Profile {
  firstName: string;
  flightNumber: string;
  flightDate: string;
  flightOrigin: string;
  flightDestination: string;
  bagTag1: string;
  bagTag2: string;
  destinationHotel: string;
  destinationAddress: string;
  observations: string;
  summaries: string;
}

export type CallStatus = "idle" | "active" | "ended";
export type SummaryState = "idle" | "generating" | "done";

export interface Snapshot {
  line: string;
  phone: string;
  status: CallStatus;
  startedAt?: string;
  endedAt?: string;
  transcript: Entry[];
  profile: Profile | null;
  summaryState: SummaryState;
}

export type ServerEvent =
  | { type: "init"; snapshot: Snapshot }
  | { type: "call_started"; phone: string; startedAt: string; profile: Profile | null }
  | { type: "entry"; entry: Entry }
  | { type: "call_ended"; endedAt: string }
  | { type: "summary_generating" }
  | { type: "profile_updated"; profile: Profile | null };
