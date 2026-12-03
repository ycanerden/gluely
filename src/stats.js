// Small samples lie, so every rate in Gluely is a range. The Wilson interval stays honest
// at 3 of 5 and at 300 of 500, which a plain percentage does not.
export function wilson(hits, total, z = 1.96) {
  if (!total) return { low: 0, high: 1 };
  const p = hits / total;
  const d = 1 + (z * z) / total;
  const mid = p + (z * z) / (2 * total);
  const half = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return { low: Math.max(0, (mid - half) / d), high: Math.min(1, (mid + half) / d) };
}

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const pct = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;

export function ago(ms) {
  const say = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const hours = ms / 3600000;
  if (hours < 1) return say(Math.max(1, Math.round(ms / 60000)), 'minute');
  if (hours < 48) return say(Math.round(hours), 'hour');
  return say(Math.round(hours / 24), 'day');
}
