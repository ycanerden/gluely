// The arithmetic behind every verdict. Two kinds of number cover GTM:
//   rate   hits out of tries        reply rate, demo rate, signup conversion
//   count  hits per period          visitors a week, demos a week, signups a day
// Each gets a posterior (what the true number could be, given the data), worked out on a
// grid so there is nothing here a person can't recompute. No sampling, so the same data
// always gives the same answer.

const POINTS = 4000;
const Z_ALPHA = 1.645; // one-sided 5%
const Z_BETA = 0.842; // 80% power

function moments(type, hits, n) {
  if (type === 'rate') {
    const a = hits + 0.5;
    const b = n - hits + 0.5;
    return { mean: a / (a + b), sd: Math.sqrt((a * b) / ((a + b) ** 2 * (a + b + 1))) };
  }
  const shape = hits + 0.5;
  return { mean: shape / n, sd: Math.sqrt(shape) / n };
}

// Jeffreys priors: Beta(0.5, 0.5) for a rate, Gamma(0.5, 0) for a count. They lean on the
// data as little as a prior can, so a handful of tries is not mistaken for a result.
const logDensity = (type, hits, n, x) => (type === 'rate'
  ? (hits - 0.5) * Math.log(x) + (n - hits - 0.5) * Math.log1p(-x)
  : (hits - 0.5) * Math.log(x) - n * x);

function makeGrid(type, arms) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const arm of arms) {
    const { mean, sd } = moments(type, arm.hits, arm.n);
    lo = Math.min(lo, mean - 8 * sd);
    hi = Math.max(hi, mean + 8 * sd);
  }
  lo = Math.max(lo, 0);
  if (type === 'rate') hi = Math.min(hi, 1);
  const step = (hi - lo) / POINTS;
  return { lo, hi, step, xs: Array.from({ length: POINTS }, (_, i) => lo + (i + 0.5) * step) };
}

function weights(type, { hits, n }, xs) {
  const logs = xs.map((x) => logDensity(type, hits, n, x));
  const top = Math.max(...logs);
  const raw = logs.map((l) => Math.exp(l - top));
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((w) => w / sum);
}

// How much of the belief sits below x.
function massBelow(grid, w, x) {
  if (x <= grid.lo) return 0;
  if (x >= grid.hi) return 1;
  const pos = (x - grid.lo) / grid.step;
  const whole = Math.floor(pos);
  let mass = 0;
  for (let i = 0; i < whole; i++) mass += w[i];
  return mass + w[whole] * (pos - whole);
}

function quantile(grid, w, q) {
  let mass = 0;
  for (let i = 0; i < w.length; i++) {
    if (mass + w[i] >= q) return grid.lo + (i + (w[i] ? (q - mass) / w[i] : 0)) * grid.step;
    mass += w[i];
  }
  return grid.hi;
}

// How many tries (or periods) it takes to tell `target` from `baseline`, four times in five.
// against says what the baseline is: nothing (a fixed number), { n } (measured once, with n
// tries behind it) or { control: true } (a control arm that grows beside the bet). A baseline
// that was itself measured adds its own noise, so it takes more tries to beat.
// Returns Infinity when the baseline is too thin for any sample to settle it.
export function sampleSize(type, baseline, target, against = {}) {
  if (![baseline, target].every((v) => Number.isFinite(v) && v >= 0) || baseline === target) return null;
  const spread = type === 'rate' ? (p) => p * (1 - p) : (l) => l;
  const gap = (target - baseline) ** 2;
  const z = (Z_ALPHA + Z_BETA) ** 2;
  let n;
  if (against.control) n = (z * (spread(baseline) + spread(target))) / gap;
  else if (against.n > 0) {
    const room = gap / z - spread(baseline) / against.n;
    if (room <= 0) return Infinity;
    n = spread(target) / room;
  } else n = (Z_ALPHA * Math.sqrt(spread(baseline)) + Z_BETA * Math.sqrt(spread(target))) ** 2 / gap;
  return Math.max(1, Math.ceil(n));
}

// Every look at the data is another chance to be fooled by luck. The bar for calling a
// result rises with the number of looks, so checking often can't manufacture a winner.
export const barFor = (looks) => {
  const slack = 0.05 / Math.max(1, looks);
  return { win_at: 1 - slack, lose_at: slack };
};

// baseline is { value } for a number you were told, or { hits, n } for one that was measured.
// A measured baseline carries its own doubt, so a thin baseline makes a win harder to call.
export function compare({ type, hits, n, baseline, target = null, direction = 'up' }) {
  if (!n) return null;
  const arm = { hits, n };
  const measured = baseline && baseline.n > 0;
  const base = measured ? { hits: baseline.hits, n: baseline.n } : null;
  const grid = makeGrid(type, base ? [arm, base] : [arm]);
  const w = weights(type, arm, grid.xs);
  const up = direction !== 'down';

  let above = null;
  if (base) {
    const wb = weights(type, base, grid.xs);
    let below = 0;
    above = 0;
    for (let i = 0; i < w.length; i++) {
      above += w[i] * (below + wb[i] / 2);
      below += wb[i];
    }
  } else if (baseline && Number.isFinite(baseline.value)) {
    above = 1 - massBelow(grid, w, baseline.value);
  }
  const reach = target === null || target === undefined ? null : 1 - massBelow(grid, w, target);
  const flip = (p) => (p === null ? null : up ? p : 1 - p);
  const clamp = (p) => (p === null ? null : Math.min(1, Math.max(0, p)));

  return {
    rate: hits / n,
    could_be: [quantile(grid, w, 0.025), quantile(grid, w, 0.975)],
    baseline: measured ? baseline.hits / baseline.n : baseline?.value ?? null,
    baseline_measured: Boolean(measured),
    p_beats_baseline: clamp(flip(above)),
    p_hits_target: clamp(flip(reach)),
  };
}
