import { theme } from "../theme";
import { pack, type Section } from "../lib/fit";

export type Item = [value: string, label: string, color: string];

/** Items beside each other, on as many rows as they need. */
export function itemRows(items: Item[], gap: number, room: number, drop: number): Section {
  const rows = pack(items.map(([value, label]) => value.length + label.length), gap, room);
  return { rows: rows.length, drop, node: (
    <box style={{ flexDirection: "column", alignItems: "center" }}>
      {rows.map((row, i) => (
        <box key={i} style={{ flexDirection: "row", gap, height: 1 }}>
          {row.map((n) => {
            const [value, label, color] = items[n]!;
            return (
              <text key={n}>
                <span fg={color}>{value}</span>
                <span fg={theme.fgFaint}>{label}</span>
              </text>
            );
          })}
        </box>
      ))}
    </box>
  ) };
}

/** What `fit` chose, in the middle of the screen. */
export function Sections({ kept, gap }: { kept: Section[]; gap: 0 | 1 }) {
  return (
    <box style={{ flexDirection: "column", width: "100%", height: "100%", justifyContent: "center", alignItems: "center", overflow: "hidden", gap }}>
      {kept.map((s, i) => <box key={i} style={{ height: s.rows, flexShrink: 0, alignItems: "center" }}>{s.node}</box>)}
    </box>
  );
}
