const fold = (text) => text.toLowerCase();

function subsequence(needle, hay) {
  let at = 0;
  let gaps = 0;
  let last = -1;
  for (const ch of needle) {
    const found = hay.indexOf(ch, at);
    if (found < 0) {
      return null;
    }
    if (last >= 0 && found > last + 1) {
      gaps += found - last - 1;
    }
    last = found;
    at = found + 1;
  }
  return gaps;
}

export function score(row, query) {
  if (!query) {
    return 0;
  }
  const needle = fold(query);
  const name = fold(row.name);
  const leaf = name.includes("::") ? name.slice(name.indexOf("::") + 2) : name;

  if (leaf === needle) {
    return 1000;
  }
  if (name === needle) {
    return 950;
  }
  if (leaf.startsWith(needle)) {
    return 820 - leaf.length;
  }
  if (name.startsWith(needle)) {
    return 760 - name.length;
  }
  if (leaf.includes(needle)) {
    return 640 - leaf.indexOf(needle) * 4 - leaf.length;
  }
  if (name.includes(needle)) {
    return 560 - name.length;
  }
  const gaps = subsequence(needle, leaf);
  if (gaps !== null) {
    return 420 - gaps * 6 - leaf.length;
  }
  const detail = fold(row.detail ?? "");
  if (detail.includes(needle)) {
    return 160 - detail.indexOf(needle);
  }
  return -1;
}

const WEIGHT = { mod: 24, struct: 18, enum: 18, trait: 18, fn: 10, const: 8, type: 8, method: 0 };

export function rank(rows, query, limit = 40) {
  if (!query.trim()) {
    return [];
  }
  const scored = [];
  for (const row of rows) {
    const value = score(row, query.trim());
    if (value < 0) {
      continue;
    }
    scored.push({ row, value: value + (WEIGHT[row.kind] ?? 0) });
  }
  scored.sort((a, b) => b.value - a.value || a.row.name.length - b.row.name.length);
  return scored.slice(0, limit).map((entry) => entry.row);
}
