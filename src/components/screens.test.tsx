import { expect, mock, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { fit, pack, wrappedRows } from "../lib/fit";

// Invented numbers. `keys` can hold the extra keys, which take a row more.
let stats = { avgWpm: 71.4, avgAccuracy: 95.2, totalSessions: 420, totalTime: 34_560_000 };
let keys = "abcdefghijklmnopqrstuvwxyz".split("");
mock.module("../lib/db", () => ({
  getAggregateStats: () => stats,
  getPersonalBests: () => ({ bestWpm: 108, bestAccuracy: 100 }),
  getWpmTrend: () => Array.from({ length: 30 }, (_, i) => 60 + ((i * 7) % 23)),
  getPerKeyAccuracy: () => keys.map((key, i) => ({ key, accuracy: 100 - (i % 5), total: 50, correct: 48 })),
}));
const { ProfileScreen } = await import("./profile-screen");
const { ResultsScreen } = await import("./results-screen");
const { StatusBar } = await import("./status-bar");

const INSIGHT = "You hold a steady pace and your misses sit in longer words like mountain and separate. Slow down a little on those and let the rhythm carry you. Try ten clean reps of each before the next session starts.";
const WHISPER = "Good round; next time ease off before each q, reach up with your left pinky and keep the other fingers on the home row.";
const result = {
  wpm: 71.4, rawWpm: 74, accuracy: 95.2, duration: 21_000, charCount: 124, errorCount: 6, wordCount: 22, gameMode: "normal", punctuation: false,
  problemKeys: ["q", "z"], problemWords: [], keyAccuracies: [{ key: "q", accuracy: 50 }, { key: "z", accuracy: 75 }], keystrokeLog: [],
} as any;

async function lines(node: any, screen: "profile" | "results", width: number, height: number) {
  const t = await testRender(
    <box style={{ flexDirection: "column", width: "100%", height: "100%" }}>
      <box style={{ flexGrow: 1 }}>{node}</box>
      <StatusBar screen={screen} />
    </box>, { width, height });
  await t.renderOnce();
  const frame = t.captureCharFrame();
  t.renderer.destroy();
  return { frame, flat: frame.replace(/[│─╭╮╰╯┌┐└┘]/g, " ").replace(/\s+/g, " ") };
}
const SIZES: [number, number][] = [[200, 50], [153, 30], [153, 24], [153, 19], [100, 19], [80, 24], [80, 16], [60, 14],
  [60, 22], [50, 24], [44, 30], [44, 16]];

for (const [w, h] of SIZES) {
  test(`profile at ${w}x${h}: no row over another`, async () => {
    for (const extra of [false, true]) {
      keys = [..."abcdefghijklmnopqrstuvwxyz", ...(extra ? [".", ",", "Shift"] : [])];
      const { frame, flat } = await lines(<ProfileScreen narrative={INSIGHT} />, "profile", w, h);
      if (process.env.SHOW) console.log(`${w}x${h}\n${frame}`);
      expect(flat).toContain("Your Typing DNA");
      expect(flat).toContain("all sessions [f]");
      expect(flat).toContain("9h 36m");
      expect(flat).toContain("tab back f filter");
      if (h >= 16 && w >= 60) expect(flat).toContain(INSIGHT);
      const shown = flat.match(/\b[a-z] \d+%/g) ?? [];
      expect([0, 26]).toContain(shown.length); // the whole grid or none of it
      if (w >= 76 && h >= 19) expect(shown.length).toBe(26);
    }
  });
  test(`result at ${w}x${h}: no row over another`, async () => {
    for (const whisper of [null, WHISPER]) for (const pb of [false, true]) {
      const { frame, flat } = await lines(<ResultsScreen result={result} previousWpm={69} whisperText={whisper} isNewPbWpm={pb} />, "results", w, h);
      if (process.env.SHOW && whisper && !pb) console.log(`${w}x${h}\n${frame}`);
      expect(flat).toContain("71.4");
      expect(flat).toContain(pb ? "New Personal Best!" : "+2.4 from last");
      expect(flat).toContain("95.2%");
      expect(flat).toContain("Problem Keys");
      expect(flat).toContain("[Q 50%] [Z 75%]");
      if (whisper) expect(flat).toContain(whisper);
      expect(flat).toContain("n next q quit p profile");
    }
  });
}

test("a line break in Claude's text takes no row of another", async () => {
  keys = [..."abcdefghijklmnopqrstuvwxyz"];
  for (let h = 12; h < 34; h++) {
    const broken = INSIGHT.replace(". Try", ".\n\nTry");
    const profile = await lines(<ProfileScreen narrative={broken} />, "profile", 100, h);
    expect(profile.flat).toContain(INSIGHT);
    expect([0, 26]).toContain((profile.flat.match(/\b[a-z] \d+%/g) ?? []).length);
    const round = await lines(<ResultsScreen result={result} previousWpm={69} whisperText={WHISPER.replace("; ", ";\n")} />, "results", 100, h);
    expect(round.flat).toContain(WHISPER);
    expect(round.flat).toContain("[Q 50%] [Z 75%]");
  }
});

test("nothing is cut off at the sides", async () => {
  stats = { avgWpm: 100.5, avgAccuracy: 98.7, totalSessions: 12345, totalTime: 434_700_000 };
  const many = { ...result, accuracy: 100, problemKeys: ["q", "z", "Shift", ",", "."], keyAccuracies: ["q", "z", "Shift", ",", "."].map((key) => ({ key, accuracy: 100 })) };
  for (let w = 44; w < 120; w++) for (const h of [16, 26, 40]) {
    const profile = await lines(<ProfileScreen narrative={null} />, "profile", w, h);
    expect(profile.flat).toContain("120h 45m");
    if (h === 40) expect((profile.flat.match(/\b[a-z] \d+%/g) ?? []).length).toBe(26);
    const round = await lines(<ResultsScreen result={many} previousWpm={null} isNewPbAccuracy />, "results", w, h);
    expect(round.flat).toContain("0:21");
    for (const key of ["[Q 100%]", "[SHIFT 100%]", "[. 100%]"]) expect(round.flat).toContain(key);
  }
});

test("what fits stays, the most important first", () => {
  const s = (rows: number, drop: number) => ({ rows, drop, node: null });
  const [title, trend, grid, text] = [s(1, 0), s(1, 3), s(3, 2), s(9, 1)];
  expect(fit([title, trend, grid, text], 6).kept).toEqual([title, trend, grid]);
  expect(fit([title, trend, grid, text], 10).kept).toEqual([title, text]);
  expect(fit([title, trend], 3)).toEqual({ kept: [title, trend], gap: 1 });
  expect(pack([3, 3, 3], 2, 8)).toEqual([[0, 1], [2]]);
  expect([wrappedRows("one two three", 7), wrappedRows("abcdefghij", 4), wrappedRows("", 9)]).toEqual([2, 3, 1]);
});

test("somebody new reads the whole message", async () => {
  const before = stats;
  stats = { avgWpm: 0, avgAccuracy: 0, totalSessions: 0, totalTime: 0 };
  for (let w = 40; w < 100; w += 4) expect((await lines(<ProfileScreen narrative={null} />, "profile", w, 20)).flat).toContain("No sessions yet. Complete a round to see your stats.");
  stats = before;
});

test("the result does not jump when the whisper comes", async () => {
  const long = Array.from({ length: 30 }, (_, i) => (i % 3 ? "steady" : "pinky")).join(" ") + ".";
  for (let w = 60; w < 160; w += 5) for (let h = 14; h < 30; h++) {
    const compact = async (whisper: string | null) => !(await lines(<ResultsScreen result={result} previousWpm={69} whisperText={whisper} />, "results", w, h)).flat.includes("[n] next round");
    expect(await compact(long)).toBe(await compact(null));
  }
});

test("a race never covers the status bar", async () => {
  const race = [1, 2, 3, 4].map((rank) => ({ playerId: `p${rank}`, name: `runner_${rank}`, rank, wpm: 90 - rank, accuracy: 95, duration: 20_000 })) as any;
  for (const w of [60, 100]) for (let h = 5; h < 30; h++) {
    const { frame, flat } = await lines(<ResultsScreen result={{ ...result, gameMode: "multiplayer" }} previousWpm={null} isMultiplayer raceResults={race} />, "results", w, h);
    expect(frame.trimEnd().split("\n").at(-1)).toMatch(/^ n next {2}q quit {2}p profile +eltyp00r/);
    expect(flat).toContain("runner_1");
    if (h >= 8) expect(flat).toContain("runner_4");
  }
});
