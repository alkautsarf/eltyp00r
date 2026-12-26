import { afterEach, beforeEach, expect, mock, test } from "bun:test";

// A stand-in for Claude: `reply` decides what a question gets, given the token it was asked with.
type Reply = { text?: string; status?: number; limit?: number; die?: boolean };
let reply: (prompt: string, token: string | undefined) => Reply;
let log: { prompt: string; token?: string }[] = [];
let starts = 0;
let failStart = false;
let token: string | null = "made-up-1";
let tokenAsked = 0;
let tokenWait = 0;
let allowed = true;

mock.module("@anthropic-ai/claude-agent-sdk", () => ({
  query({ prompt, options }: any) {
    if (failStart) throw new Error("no claude");
    starts++;
    const mine = options.env.ANTHROPIC_AUTH_TOKEN as string | undefined;
    let closed = false;
    const stream = (async function* () {
      for await (const question of prompt) {
        if (closed) return;
        const text = question.message.content as string;
        log.push({ prompt: text, token: mine });
        await Bun.sleep(5);
        const r = reply(text, mine);
        if (r.die) throw new Error("gone");
        if (r.limit) yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: r.limit } };
        yield { type: "result", subtype: "success", is_error: !!r.status, api_error_status: r.status ?? null, result: r.text ?? "an error text" };
      }
    })() as any;
    stream.close = () => { closed = true; };
    return stream;
  },
}));
mock.module("./fallback", () => ({
  fallbackAllowed: () => allowed,
  consoleToken: async () => { tokenAsked++; await Bun.sleep(tokenWait); return token; },
}));

const ai = await import("./ai");
const round = (wpm: number) => ({ wpm, accuracy: 95, errorCount: 1, charCount: 100, problemKeys: [], problemWords: [] }) as any;
const ask = (wpm: number) => ai.getWhisper(round(wpm), "");
const wpmOf = (prompt: string) => /(\d+) WPM/.exec(prompt)?.[1];
const good = (prompt: string): Reply => ({ text: `for ${wpmOf(prompt)}` });
const later = () => Math.floor(Date.now() / 1000) + 3600;
const settled = <T>(p: Promise<T>) => Promise.race([p, Bun.sleep(1500).then(() => { throw new Error("hangs"); })]);

beforeEach(() => {
  log = []; starts = 0; failStart = false; token = "made-up-1"; tokenAsked = 0; tokenWait = 0; allowed = true;
  reply = good;
  ai.initAI();
});
afterEach(() => ai.closeAISession());

test("each question gets its own answer, one at a time", async () => {
  expect(await settled(Promise.all([ask(1), ask(2), ask(3)]))).toEqual(["for 1", "for 2", "for 3"]);
  expect(starts).toBe(1);
});

test("at the plan's limit the same questions are asked again with the token", async () => {
  reply = (p, t) => (t ? good(p) : { status: 429, limit: later() });
  expect(await settled(Promise.all([ask(1), ask(2)]))).toEqual(["for 1", "for 2"]);
  expect(log.map((l) => l.token)).toEqual([undefined, "made-up-1", "made-up-1"]);
});

test("without the fallback an error stays silent and the session stays", async () => {
  allowed = false;
  reply = () => ({ status: 429, limit: later() });
  expect(await settled(Promise.all([ask(1), ask(2)]))).toEqual(["", ""]);
  reply = good;
  expect(await settled(ask(3))).toBe("for 3");
  expect([starts, tokenAsked]).toEqual([1, 0]);
});

test("a 429 that is not the plan's limit does not use the credits", async () => {
  reply = () => ({ status: 429 });
  expect(await settled(ask(1))).toBe("");
  expect(tokenAsked).toBe(0);
});

test("back to the plan once its limit has reset", async () => {
  reply = (p, t) => (t ? good(p) : { status: 429, limit: Math.floor(Date.now() / 1000) - 1 });
  await settled(ask(1));
  reply = good;
  expect(await settled(ask(2))).toBe("for 2");
  expect(log.at(-1)!.token).toBeUndefined();
});

test("a token that ran out is renewed once", async () => {
  reply = (p, t) => (t === "made-up-2" ? good(p) : t ? (token = "made-up-2", { status: 401 }) : { status: 429, limit: later() });
  expect(await settled(ask(1))).toBe("for 1");
  reply = (_, t) => (t ? { status: 401 } : { status: 429, limit: later() });
  expect(await settled(ask(2))).toBe("");
});

test("no token: nothing hangs, also what is asked meanwhile", async () => {
  token = null; tokenWait = 60;
  reply = () => ({ status: 429, limit: later() });
  const first = ask(1);
  await Bun.sleep(30);
  expect(await settled(Promise.all([first, ask(2), ask(3)]))).toEqual(["", "", ""]);
  reply = good;
  expect(await settled(ask(4))).toBe("for 4");
});

test("Claude cannot be started again: silent, and it tries again later", async () => {
  tokenWait = 30;
  reply = (p, t) => (t ? good(p) : { status: 429, limit: later() });
  const first = ask(1);
  await Bun.sleep(15);
  failStart = true;
  expect(await settled(first)).toBe("");
  failStart = false; reply = good;
  expect(await settled(ask(2))).toBe("for 2");
});

test("a session that dies answers with nothing, the next question starts a new one", async () => {
  reply = () => ({ die: true });
  expect(await settled(Promise.all([ask(1), ask(2)]))).toEqual(["", ""]);
  reply = good;
  expect(await settled(ask(3))).toBe("for 3");
});

test("closing leaves nobody waiting", async () => {
  const open = [ask(1), ask(2)];
  await Bun.sleep(1);
  ai.closeAISession();
  expect(await settled(Promise.all(open))).toEqual(["", ""]);
});
