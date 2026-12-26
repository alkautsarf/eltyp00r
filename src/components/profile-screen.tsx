import { useTerminalDimensions } from "@opentui/react";
import { theme } from "../theme";
import { fit, oneParagraph, wrappedRows, type Section } from "../lib/fit";
import { itemRows, Sections } from "./sections";
import { getAggregateStats, getPersonalBests, getWpmTrend, getPerKeyAccuracy } from "../lib/db";
import type { KeyAccuracy } from "../types";

interface ProfileScreenProps {
  narrative: string | null;
  punctuationFilter?: boolean;
}

const NO_SESSIONS = "No sessions yet. Complete a round to see your stats.";

export function ProfileScreen({ narrative: insight, punctuationFilter }: ProfileScreenProps) {
  const narrative = insight && oneParagraph(insight);
  const stats = getAggregateStats(punctuationFilter);
  const bests = getPersonalBests(punctuationFilter);
  const wpmTrend = getWpmTrend(30, punctuationFilter);
  const keyAccuracies = getPerKeyAccuracy();

  const totalMins = Math.floor(stats.totalTime / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const timeStr = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;

  const filterLabel = punctuationFilter === undefined
    ? "all sessions"
    : punctuationFilter
      ? "punctuation only"
      : "no punctuation";

  const { width, height } = useTerminalDimensions();
  const room = height - 1; // the status bar
  const showExtras = punctuationFilter !== false;
  const gridRows = (cols: number) =>
    Math.ceil(26 / cols) + (showExtras && EXTRA_KEYS.some((ek) => keyAccuracies.some((ka) => ka.key === ek.key)) ? 1 : 0);
  const fullRows =
    5 + (wpmTrend.length > 0 ? 3 : 0) + (keyAccuracies.length > 0 ? 2 + gridRows(9) : 0) +
    (narrative ? 4 + wrappedRows(narrative, width - 4) : 0) + (stats.totalSessions === 0 ? 2 : 0);

  // The full version needs the width of its key grid, 9 keys of 8 columns.
  if (fullRows > room || width < 76) {
    const textWidth = Math.min(width - 4, 140);
    const cols = Math.max(1, Math.min(13, Math.floor((width - 2) / 8))); // "a 100%  "
    const paragraph = (text: string, color: string, drop: number): Section => ({
      rows: wrappedRows(text, textWidth), drop, node: <box style={{ width: textWidth }}><text fg={color}>{text}</text></box>,
    });
    const sections: Section[] = [
      {
        rows: 1, drop: 0, node: (
          <text>
            <span fg={theme.fg}>Your Typing DNA</span>
            <span fg={theme.fgFaint}>{"   "}{filterLabel} [f]</span>
          </text>
        ),
      },
      itemRows([
        [`${stats.avgWpm}`, " wpm", theme.green],
        [`${stats.avgAccuracy}%`, " accuracy", theme.cyan],
        [`${bests.bestWpm}`, " best wpm", theme.yellow],
        [`${bests.bestAccuracy}%`, " best acc", theme.yellow],
        [`${stats.totalSessions}`, " sessions", theme.fg],
        [timeStr, "", theme.fg],
      ], 3, textWidth, 0),
    ];
    if (wpmTrend.length > 0) {
      sections.push({ rows: 1, drop: 3, node: (
        <text>
          <span fg={theme.green}>{sparkline(wpmTrend)}</span>
          <span fg={theme.fgFaint}> {wpmTrend[wpmTrend.length - 1]} wpm</span>
        </text>
      ) });
    }
    if (keyAccuracies.length > 0) {
      sections.push({ rows: gridRows(cols), drop: 2, node: <KeyGrid keyAccuracies={keyAccuracies} showExtras={showExtras} cols={cols} /> });
    }
    if (narrative) sections.push(paragraph(narrative, theme.blue, 1));
    if (stats.totalSessions === 0) sections.push(paragraph(NO_SESSIONS, theme.fgFaint, 0));
    return <Sections {...fit(sections, room)} />;
  }

  return (
    <box style={{ flexDirection: "column", width: "100%", height: "100%", justifyContent: "center", alignItems: "center" }}>
      <box style={{ flexDirection: "column", alignItems: "center" }}>
        {/* Title */}
        <text fg={theme.fg}>Your Typing DNA</text>
        <text fg={theme.fgDim}>{filterLabel} [f]</text>
        <text />

        {/* Stats + Bests row */}
        <box style={{ flexDirection: "row", gap: 3 }}>
          <box style={{ flexDirection: "column" }}>
            <text fg={theme.fgFaint}>Avg Wpm</text>
            <text>
              <span fg={theme.green}>{stats.avgWpm}</span>
              <span fg={theme.fgFaint}> wpm</span>
            </text>
          </box>
          <box style={{ flexDirection: "column" }}>
            <text fg={theme.fgFaint}>Accuracy</text>
            <text>
              <span fg={theme.cyan}>{stats.avgAccuracy}</span>
              <span fg={theme.fgFaint}>%</span>
            </text>
          </box>
          <box style={{ flexDirection: "column" }}>
            <text fg={theme.fgFaint}>Best Wpm</text>
            <text>
              <span fg={theme.yellow}>{bests.bestWpm}</span>
              <span fg={theme.fgFaint}> wpm</span>
            </text>
          </box>
          <box style={{ flexDirection: "column" }}>
            <text fg={theme.fgFaint}>Best Acc</text>
            <text>
              <span fg={theme.yellow}>{bests.bestAccuracy}</span>
              <span fg={theme.fgFaint}>%</span>
            </text>
          </box>
          <box style={{ flexDirection: "column" }}>
            <text fg={theme.fgFaint}>Sessions</text>
            <text fg={theme.fg}>{stats.totalSessions}</text>
          </box>
          <box style={{ flexDirection: "column" }}>
            <text fg={theme.fgFaint}>Time</text>
            <text fg={theme.fg}>{timeStr}</text>
          </box>
        </box>

        {/* WPM Trend */}
        {wpmTrend.length > 0 && (
          <box style={{ flexDirection: "column", paddingTop: 1 }}>
            <text fg={theme.fgFaint}>Wpm Trend</text>
            <text>
              <span fg={theme.green}>{sparkline(wpmTrend)}</span>
              <span fg={theme.fgFaint}>
                {" "}
                {wpmTrend[wpmTrend.length - 1]} wpm
              </span>
            </text>
          </box>
        )}

        {/* Per-key accuracy — compact grid */}
        {keyAccuracies.length > 0 && (
          <box style={{ flexDirection: "column", paddingTop: 1 }}>
            <text fg={theme.fgFaint}>Per-Key Accuracy</text>
            <KeyGrid keyAccuracies={keyAccuracies} showExtras={showExtras} />
          </box>
        )}

        {/* AI Coach */}
        {narrative && (
          <box
            style={{ flexDirection: "column", paddingLeft: 1, paddingRight: 1, marginTop: 1 }}
            border
            borderColor={theme.border}
          >
            <text fg={theme.fgFaint}>Claude Insight</text>
            <text fg={theme.blue}>{narrative}</text>
          </box>
        )}

        {stats.totalSessions === 0 && (
          <box style={{ paddingTop: 1 }}>
            <text fg={theme.fgFaint}>{NO_SESSIONS}</text>
          </box>
        )}
      </box>
    </box>
  );
}

function sparkline(values: number[]): string {
  if (values.length === 0) return "";
  const blocks = ["\u2581", "\u2582", "\u2583", "\u2584", "\u2585", "\u2586", "\u2587", "\u2588"];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  return values.map((v) => blocks[Math.min(7, Math.round(((v - min) / range) * 7))]).join("");
}

function accuracyColor(accuracy: number): string {
  if (accuracy >= 90) return theme.green;
  if (accuracy >= 75) return theme.yellow;
  return theme.red;
}

const EXTRA_KEYS: { key: string; label: string }[] = [
  { key: ".", label: "." },
  { key: ",", label: "," },
  { key: "?", label: "?" },
  { key: "Shift", label: "Aa" },
];

function KeyGrid({ keyAccuracies, showExtras, cols = 9 }: { keyAccuracies: KeyAccuracy[]; showExtras: boolean; cols?: number }) {
  const keyMap = new Map(keyAccuracies.map((ka) => [ka.key, ka]));
  const letters = "abcdefghijklmnopqrstuvwxyz".split("");
  const rows: string[][] = [];

  for (let i = 0; i < letters.length; i += cols) {
    rows.push(letters.slice(i, i + cols));
  }

  const hasExtraData = showExtras && EXTRA_KEYS.some((ek) => keyMap.has(ek.key));

  return (
    <box style={{ flexDirection: "column", gap: 0 }}>
      {rows.map((row, rowIdx) => (
        <text key={rowIdx}>
          {row.map((letter) => {
            const ka = keyMap.get(letter);
            if (!ka) {
              return (
                <span key={letter} fg={theme.fgDim}>
                  {letter} --{"  "}
                </span>
              );
            }
            const pct = ka.accuracy.toString().padStart(2, " ");
            return (
              <span key={letter} fg={accuracyColor(ka.accuracy)}>
                {letter} {pct}% {" "}
              </span>
            );
          })}
        </text>
      ))}
      {hasExtraData && (
        <text>
          {EXTRA_KEYS.map((ek) => {
            const ka = keyMap.get(ek.key);
            if (!ka) {
              return (
                <span key={ek.key} fg={theme.fgDim}>
                  {ek.label.padStart(2)} --{"  "}
                </span>
              );
            }
            const pct = ka.accuracy.toString().padStart(2, " ");
            return (
              <span key={ek.key} fg={accuracyColor(ka.accuracy)}>
                {ek.label.padStart(2)} {pct}% {" "}
              </span>
            );
          })}
        </text>
      )}
    </box>
  );
}
