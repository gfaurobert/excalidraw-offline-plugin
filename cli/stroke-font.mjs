// Original single-line font on a grid 4 units wide and 6 units tall.
// Each glyph is a list of polylines; pairs of digits encode x and y.
const raw = {
  A: "06 20 46|13 33",
  B: "00 06|00 30 40 41 32 02|32 43 45 36 06",
  C: "41 30 10 01 05 16 36 45",
  D: "00 06 26 44 42 20 00",
  E: "40 00 06 46|03 33",
  F: "40 00 06|03 33",
  G: "41 30 10 01 05 16 36 45 43 23",
  H: "00 06|40 46|03 43",
  I: "10 30|20 26|16 36",
  J: "40 45 36 16 05",
  K: "00 06|40 03 46",
  L: "00 06 46",
  M: "06 00 23 40 46",
  N: "06 00 46 40",
  O: "10 30 41 45 36 16 05 01 10",
  P: "06 00 30 41 42 33 03",
  Q: "10 30 41 45 36 16 05 01 10|34 46",
  R: "06 00 30 41 42 33 03|23 46",
  S: "41 30 10 01 02 13 33 44 45 36 16 05",
  T: "00 40|20 26",
  U: "00 05 16 36 45 40",
  V: "00 26 40",
  W: "00 16 23 36 40",
  X: "00 46|40 06",
  Y: "00 23 40|23 26",
  Z: "00 40 06 46",
  "0": "10 30 41 45 36 16 05 01 10",
  "1": "11 20 26|16 36",
  "2": "01 10 30 41 42 06 46",
  "3": "00 40 23 33 44 45 36 06",
  "4": "36 30 04 44",
  "5": "40 00 03 33 44 45 36 06",
  "6": "40 20 01 05 16 36 45 44 33 13 04",
  "7": "00 40 16",
  "8": "10 30 41 42 33 13 02 01 10|13 04 05 16 36 45 44 33",
  "9": "06 26 45 41 30 10 01 02 13 33 42",
  ".": "25 26",
  ",": "25 16",
  "!": "20 24|25 26",
  "?": "01 10 30 41 42 23 24|25 26",
  "-": "03 43",
  "+": "03 43|21 25",
  "=": "02 42|04 44",
  "/": "06 40",
  ":": "21 22|24 25",
  "'": "20 21",
  "(": "30 11 15 36",
  ")": "10 31 35 16",
  "_": "06 46",
  "*": "11 35|31 15|03 43",
  "<": "41 03 45",
  ">": "01 43 05",
};

export const FONT = new Map(
  Object.entries(raw).map(([ch, def]) => [
    ch,
    def.split("|").map((line) => line.split(" ").map((p) => [Number(p[0]), Number(p[1])])),
  ]),
);

export function textStrokes(x, y, size, text) {
  if (text.length === 0) throw new Error("invalid text: text must not be empty");
  if (text.length > 200) throw new Error("invalid text: maximum length is 200 characters");
  const unit = size / 6;
  const out = [];
  let cursor = x;
  for (const original of text) {
    const ch = original >= "a" && original <= "z" ? original.toUpperCase() : original;
    if (ch === " ") {
      cursor += 6 * unit;
      continue;
    }
    const glyph = FONT.get(ch);
    if (!glyph) throw new Error(`unsupported text character: ${JSON.stringify(original)}`);
    for (const line of glyph) out.push(line.map(([gx, gy]) => [cursor + gx * unit, y + gy * unit]));
    cursor += 6 * unit;
  }
  if (out.length === 0) throw new Error("invalid text: text contains only spaces");
  return out;
}
