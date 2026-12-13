// Each letter occupies one rectangular chart area. The picker and the live
// grid use the same definition, including for asymmetric arrangements.
const grid = (width: number, height: number) => {
  const cells = "abcdefghijklmnop";
  return Array.from({ length: height }, (_, i) =>
    cells.slice(i * width, (i + 1) * width),
  ).join(" ");
};
const patterns = [
  [["a", "Один график"]],
  [
    ["ab", "Рядом"],
    ["a b", "Друг над другом"],
  ],
  [
    ["abc", "В ряд"],
    ["a b c", "В столбец"],
    ["ab ac", "Большой слева"],
    ["ab cb", "Большой справа"],
    ["aa bc", "Большой сверху"],
    ["ab cc", "Большой снизу"],
  ],
  [
    ["ab cd", "Сетка 2 × 2"],
    ["abcd", "В ряд"],
    ["a b c d", "В столбец"],
    ["ab ac ad", "Большой слева"],
    ["ab cb db", "Большой справа"],
    ["aaa bcd", "Большой сверху"],
    ["abc ddd", "Большой снизу"],
  ],
  [
    ["abb cde", "Широкий справа"],
    ["aab cde", "Широкий слева"],
    ["abc dde", "Широкий снизу"],
    ["abc ade", "Большой слева"],
    ["abc dec", "Большой справа"],
    ["abcde", "В ряд"],
    ["a b c d e", "В столбец"],
  ],
  [
    ["abc def", "Сетка 3 × 2"],
    ["ab cd ef", "Сетка 2 × 3"],
    ["aabc aade ffff", "Широкий снизу"],
    ["aaaa bbcd bbef", "Широкий сверху"],
    ["abcdef", "В ряд"],
    ["a b c d e f", "В столбец"],
  ],
  [
    ["abcd efgg", "Широкий снизу"],
    ["aabc defg", "Широкий сверху"],
    ["abc ade afg", "Большой слева"],
    ["abc dec fgc", "Большой справа"],
    ["abcdefg", "В ряд"],
    ["a b c d e f g", "В столбец"],
  ],
  [
    ["abcd efgh", "Сетка 4 × 2"],
    ["ab cd ef gh", "Сетка 2 × 4"],
    ["aabc aade fghh", "Большой сверху слева"],
    ["abcc decc ffgh", "Большой сверху справа"],
    ["abcdefgh", "В ряд"],
    ["a b c d e f g h", "В столбец"],
  ],
  [
    [grid(3, 3), "Сетка 3 × 3"],
    [grid(9, 1), "В ряд"],
    [grid(1, 9), "В столбец"],
    ["abcde fghii", "Широкий снизу"],
  ],
  [
    [grid(5, 2), "Сетка 5 × 2"],
    [grid(10, 1), "В ряд"],
    [grid(2, 5), "Сетка 2 × 5"],
  ],
  [
    [grid(6, 2), "Сетка 6 × 2"],
    [grid(4, 3), "Сетка 4 × 3"],
    [grid(3, 4), "Сетка 3 × 4"],
  ],
  [[grid(7, 2), "Сетка 7 × 2"]],
  [
    [grid(8, 2), "Сетка 8 × 2"],
    [grid(4, 4), "Сетка 4 × 4"],
  ],
] as const;
export const groups = patterns.map((row) =>
  row.map(([id, label]) => {
    const rows = id.split(" ");
    return {
      id,
      label,
      count: new Set(rows.join("")).size,
      rows: rows.length,
      columns: rows[0].length,
      areas: rows.map((r) => '"' + r.split("").join(" ") + '"').join(" "),
    };
  }),
);
export type Layout = (typeof groups)[number][number];
export function layoutFor(count: number, id?: string) {
  const row = groups.find((row) => row[0].count === count) ?? groups[0];
  return row.find((item) => item.id === id) ?? row[0];
}
export function chartCount(count: number) {
  return (
    count + " " + (count === 1 ? "график" : count < 5 ? "графика" : "графиков")
  );
}
export type Axis = "columns" | "rows";
export type Sizes = Partial<Record<Axis, number[]>>;
function tracks(count: number, dimension: string, weights?: number[]) {
  const track = (n: number) =>
    "minmax(var(--chart-" + dimension + ", 0px), " + n + "fr)";
  return weights?.length === count
    ? weights.map(track).join(" ")
    : "repeat(" + count + ", " + track(1) + ")";
}
export function gridStyle(layout: Layout, sizes: Sizes = {}) {
  return {
    gridTemplateAreas: layout.areas,
    gridTemplateColumns: tracks(layout.columns, "width", sizes.columns),
    gridTemplateRows: tracks(layout.rows, "height", sizes.rows),
  };
}

// A divider only spans cells where two different chart areas meet.
export function dividers(layout: Layout, axis: Axis) {
  const cells = layout.id.split(" ");
  const vertical = axis === "columns";
  const span = vertical ? layout.rows : layout.columns;
  const cell = (i: number, j: number) => (vertical ? cells[j][i] : cells[i][j]);
  const result: { index: number; start: number; end: number }[] = [];
  for (let index = 1; index < layout[axis]; index++) {
    let start = -1;
    for (let j = 0; j <= span; j++) {
      if (j < span && cell(index - 1, j) !== cell(index, j)) {
        if (start < 0) start = j;
      } else if (start >= 0) {
        result.push({ index, start, end: j });
        start = -1;
      }
    }
  }
  return result;
}

export function resizeTracks(
  pixels: number[],
  index: number,
  delta: number,
  min: number,
) {
  const result = pixels.slice();
  const shift = Math.max(
    min - pixels[index - 1],
    Math.min(delta, pixels[index] - min),
  );
  result[index - 1] += shift;
  result[index] -= shift;
  const mean = pixels.reduce((a, b) => a + b, 0) / pixels.length;
  return result.map((n) => n / mean);
}
export const areaAt = (i: number) => String.fromCharCode(97 + i);
