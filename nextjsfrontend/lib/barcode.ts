const CODE39_PATTERNS: Record<string, string> = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  ".": "wwnnnnwnn",
  " ": "nwwnnnwnn",
  "$": "nwnwnwnnn",
  "/": "nwnwnnnwn",
  "+": "nwnnnwnwn",
  "%": "nnnwnwnwn",
  "*": "nwnnwnwnn",
};

export type BarcodeRect = { x: number; width: number };

export function encodeCode39(rawValue: string): { rects: BarcodeRect[]; width: number; text: string } {
  const cleaned = rawValue
    .trim()
    .toUpperCase()
    .replaceAll(/[^0-9A-Z\-.\s$/+%]/g, "");
  if (!cleaned) return { rects: [], width: 0, text: "" };

  const encoded = `*${cleaned}*`;
  const narrow = 2;
  const wide = 5;
  const gap = 2;
  const quietZone = 12;
  const rects: BarcodeRect[] = [];
  let cursor = quietZone;

  for (let i = 0; i < encoded.length; i += 1) {
    const pattern = CODE39_PATTERNS[encoded[i]];
    if (!pattern) continue;
    for (let j = 0; j < pattern.length; j += 1) {
      const barWidth = pattern[j] === "w" ? wide : narrow;
      if (j % 2 === 0) {
        rects.push({ x: cursor, width: barWidth });
      }
      cursor += barWidth;
    }
    if (i < encoded.length - 1) {
      cursor += gap;
    }
  }

  return { rects, width: cursor + quietZone, text: cleaned };
}
