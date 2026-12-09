/**
 * Thin OpenAI Responses API client (via global fetch) — used by:
 *  - the WhatsApp agent (tool-calling loop), and
 *  - end-of-call summarization.
 *
 * We call the REST API directly rather than pull in the SDK, to keep full
 * control over the request/response shape (which we validated against the key).
 */
import { config, OPENAI_RESPONSES_URL, USER_AGENT } from './config.js';

export type ResponsesInputItem = Record<string, unknown>;

export interface ToolDef {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type ToolHandler = (args: Record<string, unknown>) => Promise<unknown> | unknown;

interface ResponsesPayload {
  model: string;
  instructions?: string;
  input: ResponsesInputItem[] | string;
  tools?: ToolDef[];
  tool_choice?: 'auto' | 'none' | 'required';
  max_output_tokens?: number;
  text?: Record<string, unknown>;
  store?: boolean;
}

async function responsesRequest(payload: ResponsesPayload): Promise<any> {
  const res = await fetch(OPENAI_RESPONSES_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.openaiApiKey}`,
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
    },
    body: JSON.stringify({ store: false, ...payload }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Responses API ${res.status}: ${text}`);
  }
  return res.json();
}

/** Collect the assistant's plain-text output from a Responses result. */
function extractText(result: any): string {
  const parts: string[] = [];
  for (const item of result.output ?? []) {
    if (item.type === 'message') {
      for (const c of item.content ?? []) {
        if (c.type === 'output_text' && typeof c.text === 'string') parts.push(c.text);
      }
    }
  }
  return parts.join('').trim();
}

/** Return any function_call items from a Responses result. */
function extractFunctionCalls(result: any): Array<{ call_id: string; name: string; arguments: string; raw: any }> {
  const calls: Array<{ call_id: string; name: string; arguments: string; raw: any }> = [];
  for (const item of result.output ?? []) {
    if (item.type === 'function_call') {
      calls.push({ call_id: item.call_id, name: item.name, arguments: item.arguments ?? '{}', raw: item });
    }
  }
  return calls;
}

/**
 * Run a Responses turn with tool calling. Mutates `inputs` (the running
 * conversation input list) in place: appends the user turn's model output and
 * any tool results, so continuity is preserved across calls. Returns the final
 * assistant text.
 */
export async function runResponsesWithTools(opts: {
  model: string;
  instructions: string;
  inputs: ResponsesInputItem[];
  tools: ToolDef[];
  handlers: Record<string, ToolHandler>;
  maxIterations?: number;
}): Promise<string> {
  const { model, instructions, inputs, tools, handlers } = opts;
  const maxIterations = opts.maxIterations ?? 6;

  for (let i = 0; i < maxIterations; i++) {
    const result = await responsesRequest({
      model,
      instructions,
      input: inputs,
      tools,
      tool_choice: 'auto',
    });

    const calls = extractFunctionCalls(result);
    if (calls.length === 0) {
      const text = extractText(result);
      // Persist the assistant message for continuity.
      inputs.push({ role: 'assistant', content: text });
      return text;
    }

    // Execute each tool call and feed outputs back in.
    for (const call of calls) {
      inputs.push(call.raw); // echo the function_call item back
      let output: unknown;
      try {
        const args = call.arguments ? JSON.parse(call.arguments) : {};
        const handler = handlers[call.name];
        output = handler ? await handler(args) : { error: `unknown tool ${call.name}` };
      } catch (err) {
        output = { error: String(err) };
      }
      inputs.push({
        type: 'function_call_output',
        call_id: call.call_id,
        output: typeof output === 'string' ? output : JSON.stringify(output),
      });
    }
  }
  return "I'm sorry — I'm having trouble completing that right now.";
}

/**
 * Ask the model to distill a call transcript into observations + summaries.
 * Returns plain strings (never throws into the caller — logs and returns empty).
 */
export async function generateObservationsAndSummaries(
  transcript: string,
): Promise<{ observations: string; summaries: string }> {
  try {
    const result = await responsesRequest({
      model: config.summaryModel,
      instructions:
        'You are a post-call analyst for an airline baggage support line. ' +
        'Given the call transcript, produce a concise JSON object with two string fields: ' +
        '"observations" (key facts, customer state, and commitments made, as short bullet-like sentences) and ' +
        '"summaries" (a 2-3 sentence narrative summary of what happened and what was promised). ' +
        'Respond with ONLY the JSON object, no markdown fences.',
      input: `Transcript:\n${transcript}`,
      max_output_tokens: 600,
    });
    const text = extractTextLoose(result);
    const parsed = JSON.parse(stripFences(text));
    return {
      observations: String(parsed.observations ?? ''),
      summaries: String(parsed.summaries ?? ''),
    };
  } catch (err) {
    console.error('[summary] failed to generate observations/summaries:', err);
    return { observations: '', summaries: '' };
  }
}

function extractTextLoose(result: any): string {
  const t = (result.output ?? [])
    .flatMap((i: any) => (i.content ?? []).filter((c: any) => c.type === 'output_text').map((c: any) => c.text))
    .join('');
  return (t || result.output_text || '').trim();
}

function stripFences(s: string): string {
  return s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
}
