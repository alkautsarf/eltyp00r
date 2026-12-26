import { query } from "@anthropic-ai/claude-agent-sdk";
import type { SDKUserMessage, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { RoundResult } from "../types";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { execSync } from "node:child_process";
import { resolveModel } from "./model";
import { consoleToken, fallbackAllowed } from "./fallback";

const MODEL = resolveModel();

// In compiled binaries, import.meta.url points to $bunfs virtual filesystem
// where cli.js doesn't exist. Find the system claude binary instead.
const IS_COMPILED = import.meta.url.includes("$bunfs");

function findClaudeBinary(): string | null {
  const local = join(homedir(), ".local", "bin", "claude");
  if (existsSync(local)) return local;
  try {
    const found = execSync("which claude 2>/dev/null", { encoding: "utf8" }).trim();
    if (found && existsSync(found)) return found;
  } catch {}
  return null;
}

const claudeCodePath = IS_COMPILED ? findClaudeBinary() : undefined;

const SYSTEM_BASE = `You are a typing coach inside eltyp00r, a terminal typing trainer. Be concise, encouraging, and specific. Write like a human. Never use em-dashes or en-dashes. Never use markdown formatting (no **bold**, *italic*, headers, or lists). Output plain text only. Avoid AI jargon like "delve", "leverage", "seamless", "robust", "utilize", "cutting-edge". Use simple, natural, conversational language.`;

// --- Persistent streaming session ---

interface Question { prompt: string; resolve: (text: string) => void }

interface Session {
  stream: ReturnType<typeof query>;
  token: string | null; // set: it runs on the Console organization's API credits
  over: boolean;
  wake: (() => void) | null;
}

// One question at a time: the next one goes out after the answer to the last.
// Sent together, Claude may answer several in one turn, with one result.
const waiting: Question[] = [];
let asked: Question | null = null;
let session: Session | null = null;
let planBackAt = 0; // when the plan's limit resets
let renewed = false; // the token was renewed since the last good answer

async function* questions(s: { over: boolean; wake: (() => void) | null }): AsyncGenerator<SDKUserMessage> {
  while (!s.over) {
    if (asked || waiting.length === 0) {
      await new Promise<void>((resolve) => { s.wake = resolve; });
      continue;
    }
    asked = waiting.shift()!;
    yield {
      type: "user",
      message: { role: "user", content: asked.prompt },
      parent_tool_use_id: null,
      session_id: "",
    } as SDKUserMessage;
  }
}

function answer(text: string) {
  const question = asked;
  asked = null;
  question?.resolve(text);
  session?.wake?.();
}

// Nobody will answer these any more. An empty text never leaves the caller hanging.
function giveUp() {
  const all = asked ? [asked, ...waiting] : [...waiting];
  asked = null;
  waiting.length = 0;
  for (const question of all) question.resolve("");
}

function end(s: Session) {
  s.over = true;
  s.wake?.();
  try { s.stream.close(); } catch {}
  if (session === s) session = null;
}

function startSession(token: string | null = null) {
  const s = { token, over: false, wake: null } as unknown as Session;
  s.stream = query({
    prompt: questions(s),
    options: {
      model: MODEL,
      systemPrompt: SYSTEM_BASE,
      tools: [],
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      effort: "low",
      persistSession: false,
      settingSources: [],
      // settingSources: [] does not stop the CLI from loading the account's
      // claude.ai connectors (~105 tools, ~64K tokens per new session). The env
      // switch, not settings.disableClaudeAiConnectors, because the compiled
      // binary runs the system `claude`, and an older CLI ignores that key.
      env: {
        ...process.env,
        ENABLE_CLAUDEAI_MCP_SERVERS: "false",
        ...(token ? { ANTHROPIC_AUTH_TOKEN: token } : {}),
      },
      ...(claudeCodePath ? { pathToClaudeCodeExecutable: claudeCodePath } : {}),
    },
  });
  session = s;
  void listen(s);
}

async function listen(s: Session) {
  let limitResetsAt = 0; // seconds; set once the plan has refused
  let needsToken = false;
  try {
    for await (const msg of s.stream as AsyncIterable<SDKMessage>) {
      if (msg.type === "rate_limit_event") {
        const { status, resetsAt, errorCode } = msg.rate_limit_info;
        // "credits_required" is about the model or the context size, not about a limit that resets.
        limitResetsAt = status === "rejected" && !errorCode ? resetsAt ?? Date.now() / 1000 + 3600 : 0;
      }
      if (msg.type !== "result" || !asked) continue;
      if (msg.subtype === "success" && !msg.is_error) {
        renewed = false;
        answer(((msg.result as string) || "").replace(/^\n+/, "").trim());
        continue;
      }
      const status = "api_error_status" in msg ? msg.api_error_status : undefined;
      if (!s.token && status === 429 && limitResetsAt && fallbackAllowed()) {
        planBackAt = limitResetsAt * 1000;
        needsToken = true;
        break;
      }
      if (s.token && status === 401 && !renewed) { // it lives for some hours only
        renewed = true;
        needsToken = true;
        break;
      }
      // An error can come as "success", with its message as the result: that is no coaching.
      answer("");
    }
  } catch {
    // Session died
  }
  if (session !== s) return; // closed on purpose
  const token = needsToken ? await consoleToken() : null;
  if (session !== s) return;
  end(s);
  if (token) {
    if (asked) waiting.unshift(asked); // ask the same again
    asked = null;
    try {
      startSession(token);
      return;
    } catch {
      session = null;
    }
  }
  giveUp();
}

let aiInitialized = false;

export function initAI(): boolean {
  if (IS_COMPILED && !claudeCodePath) return false;
  try {
    startSession();
    aiInitialized = true;
    return true;
  } catch {
    return false;
  }
}

async function sendQuery(prompt: string): Promise<string> {
  if (!aiInitialized) return "";
  // The plan's limit has reset: back to the plan.
  if (session?.token && !asked && waiting.length === 0 && Date.now() >= planBackAt) end(session);
  if (!session) {
    try { startSession(); } catch { return ""; }
  }
  return new Promise<string>((resolve) => {
    waiting.push({ prompt, resolve });
    session?.wake?.();
  });
}

export function closeAISession() {
  aiBuffer.length = 0;
  batchFetchPromise = null;
  if (session) end(session);
  giveUp();
}

// --- AI sentence batch buffer ---

const aiBuffer: string[] = [];
let batchFetchPromise: Promise<void> | null = null;

function splitIntoChunks(text: string): string[] {
  // Try splitting by sentence boundaries first
  const sentences = text.match(/[^.!?]*[.!?]+\s*/g);

  if (sentences && sentences.length > 1) {
    // Greedily combine sentences into ~120-150 char chunks
    const chunks: string[] = [];
    let current = "";
    for (const sentence of sentences) {
      const trimmed = sentence.trim();
      if (!trimmed) continue;
      if (current.length === 0) {
        current = trimmed;
      } else if (current.length + 1 + trimmed.length <= 150) {
        current += " " + trimmed;
      } else {
        if (current.length >= 20) chunks.push(current);
        current = trimmed;
      }
    }
    if (current.length >= 20) chunks.push(current);
    return chunks;
  }

  // No sentence boundaries (e.g., no punctuation mode) — split by words into ~120 char chunks
  const words = text.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const word of words) {
    if (current.length === 0) {
      current = word;
    } else if (current.length + 1 + word.length <= 130) {
      current += " " + word;
    } else {
      if (current.length >= 20) chunks.push(current);
      current = word;
    }
  }
  if (current.length >= 20) chunks.push(current);
  return chunks;
}

function fetchBatch(kbContext: string, punctuation: boolean): Promise<void> {
  if (batchFetchPromise) return batchFetchPromise;

  batchFetchPromise = (async () => {
    try {
      const punctRules = punctuation
        ? "- Use only common punctuation (periods, commas)\n- Use proper capitalization (capitalize first letter of sentences)"
        : "- No punctuation at all (no periods, commas, or any punctuation marks)\n- All lowercase";

      const prompt = `Generate 20-30 natural English sentences for typing practice, approximately 1200 characters total.
${kbContext ? `The typist struggles with these patterns:\n${kbContext}\n\nIncorporate their problem keys and problem words naturally into the sentences.` : "Generate varied, natural sentences."}

Rules:
- Output ONLY the sentences, nothing else
${punctRules}
- No quotes, no special characters
- Natural sounding, not contrived
- Target approximately 1200 characters total`;

      const text = await sendQuery(prompt);
      if (text && text.length >= 60) {
        const chunks = splitIntoChunks(text);
        aiBuffer.push(...chunks);
      }
    } finally {
      batchFetchPromise = null;
    }
  })();

  return batchFetchPromise;
}

export function flushAIBuffer(): void {
  aiBuffer.length = 0;
  batchFetchPromise = null;
}

// --- Public API ---

export async function getWhisper(result: RoundResult, kbContext: string): Promise<string> {
  const problemWordStr = result.problemWords.length > 0
    ? `Problem words this round: ${result.problemWords.slice(0, 10).map((pw) => `"${pw.word}" (${pw.errors} errors)`).join(", ")}.`
    : "";

  const prompt = `Round stats: ${result.wpm} WPM, ${result.accuracy}% accuracy, ${result.errorCount} errors out of ${result.charCount} chars.${result.punctuation ? " (punctuation mode)" : ""}
Problem keys: ${result.problemKeys.length > 0 ? result.problemKeys.join(", ") : "none"}.
${problemWordStr}
${kbContext ? `Historical context:\n${kbContext}` : "No previous data."}

Give ONE sentence of coaching advice (15-30 words). Focus on the most impactful thing to improve next round. No preamble, just the sentence.`;

  return sendQuery(prompt);
}

export async function generateAISentences(kbContext: string, punctuation: boolean = false): Promise<string> {
  // Serve from buffer if available
  if (aiBuffer.length > 0) {
    const chunk = aiBuffer.shift()!;

    // Background refetch when buffer is running low
    if (aiBuffer.length <= 2) {
      fetchBatch(kbContext, punctuation).catch(() => {});
    }

    return chunk;
  }

  // Buffer empty: fetch a new batch and return the first chunk
  await fetchBatch(kbContext, punctuation);

  if (aiBuffer.length > 0) {
    return aiBuffer.shift()!;
  }

  return "";
}

export async function getNarrative(
  aggregateStats: { avgWpm: number; avgAccuracy: number; totalSessions: number; totalTime: number },
  kbContext: string,
  filterLabel?: string
): Promise<string> {
  const totalMins = Math.round(aggregateStats.totalTime / 60000);

  const prompt = `User typing profile${filterLabel ? ` (${filterLabel})` : ""}:
- Average WPM: ${aggregateStats.avgWpm}
- Average accuracy: ${aggregateStats.avgAccuracy}%
- Total sessions: ${aggregateStats.totalSessions}
- Total practice time: ${totalMins} minutes
${kbContext ? `\nHistorical data:\n${kbContext}` : ""}

Write 2-3 sentences analyzing their typing progress. Be specific about what's working and what to focus on. End with one actionable suggestion. No preamble.`;

  return sendQuery(prompt);
}

type StatsInput = { avgWpm: number; avgAccuracy: number; totalSessions: number; totalTime: number };

function formatStats(label: string, s: StatsInput): string {
  const mins = Math.round(s.totalTime / 60000);
  return `${label}: ${s.avgWpm} avg WPM, ${s.avgAccuracy}% accuracy, ${s.totalSessions} sessions, ${mins}min practice`;
}

export async function getAllNarratives(
  allStats: StatsInput | null,
  noPunctStats: StatsInput | null,
  punctStats: StatsInput | null,
  kbContext: string
): Promise<{ all?: string; noPunct?: string; punct?: string }> {
  const sections: string[] = [];
  if (allStats && allStats.totalSessions >= 3) sections.push(formatStats("All sessions", allStats));
  if (noPunctStats && noPunctStats.totalSessions >= 3) sections.push(formatStats("Non-punctuation sessions", noPunctStats));
  if (punctStats && punctStats.totalSessions >= 3) sections.push(formatStats("Punctuation sessions", punctStats));

  if (sections.length === 0) return {};

  const prompt = `User typing profile with multiple views:
${sections.join("\n")}
${kbContext ? `\nHistorical data:\n${kbContext}` : ""}

For EACH view listed above, write 2-3 sentences analyzing their typing in that mode. Be specific about what's working and what to focus on. End each with one actionable suggestion.

Format your response EXACTLY like this (include the markers):
${allStats && allStats.totalSessions >= 3 ? "[ALL]\n<insight for all sessions>\n" : ""}${noPunctStats && noPunctStats.totalSessions >= 3 ? "[NO_PUNCT]\n<insight for non-punctuation>\n" : ""}${punctStats && punctStats.totalSessions >= 3 ? "[PUNCT]\n<insight for punctuation>" : ""}

No preamble before the first marker. Just the markers and insights.`;

  const text = await sendQuery(prompt);
  if (!text) return {};

  const result: { all?: string; noPunct?: string; punct?: string } = {};
  const markerMap: Record<string, keyof typeof result> = { ALL: "all", NO_PUNCT: "noPunct", PUNCT: "punct" };

  // Split by markers in a single pass — order-independent
  const parts = text.split(/\[(ALL|NO_PUNCT|PUNCT)\]\s*/);
  // parts alternates: [preamble, marker, content, marker, content, ...]
  for (let i = 1; i < parts.length - 1; i += 2) {
    const key = markerMap[parts[i]];
    const content = parts[i + 1]?.trim();
    if (key && content) result[key] = content;
  }

  return result;
}
