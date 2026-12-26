import type { ReactNode } from "react";

/** One block of a screen: how many rows it takes, and how soon it may go when room is short (0 never goes). */
export interface Section { rows: number; drop: number; node: ReactNode }

/** Rows that `text` takes at `width` columns when it breaks at spaces. */
export function wrappedRows(text: string, width: number): number {
  const room = Math.max(1, width);
  let rows = 1;
  let used = 0;
  for (const word of text.split(/\s+/)) {
    let length = Bun.stringWidth(word);
    if (used > 0 && used + 1 + length <= room) {
      used += 1 + length;
      continue;
    }
    if (used > 0) rows++;
    while (length > room) { rows++; length -= room; }
    used = length;
  }
  return rows;
}

/** Claude's text as one paragraph: a line break in it would take a row that nobody counted. */
export function oneParagraph(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Spreads items of these widths over rows of `room` columns, `gap` apart: the indexes in each row. */
export function pack(widths: number[], gap: number, room: number): number[][] {
  const rows: number[][] = [];
  let used = 0;
  widths.forEach((width, i) => {
    const row = rows.at(-1);
    if (row && used + gap + width <= room) {
      row.push(i);
      used += gap + width;
    } else {
      rows.push([i]);
      used = width;
    }
  });
  return rows;
}

/**
 * The sections that fit in `room` rows, with an empty row between them if there
 * is room for that. Without this the layout squeezes rows onto each other.
 */
export function fit(sections: Section[], room: number): { kept: Section[]; gap: 0 | 1 } {
  const chosen = new Set<Section>();
  let used = 0;
  // The most important first. One that is too tall leaves its room to the next.
  for (const section of [...sections].sort((a, b) => a.drop - b.drop)) {
    if (section.drop > 0 && used + section.rows > room) continue;
    chosen.add(section);
    used += section.rows;
  }
  const kept = sections.filter((s) => chosen.has(s));
  return { kept, gap: used + kept.length - 1 <= room ? 1 : 0 };
}
