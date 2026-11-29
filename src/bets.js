// A bet is one experiment: a belief about one segment on one channel, one number that
// would prove it, your own baseline, a target, and a date to stop. Plays say how to do
// something. Bets say whether it was worth doing. Every verdict here is arithmetic a
// person can recompute, and a person closes the bet.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { append, asList, read, readDay, readNumber, readShare, today } from './ledger.js';
import { addEntry, refuseNames } from './log.js';
import { idsOf } from './market.js';
import { request } from './once.js';
import { fail } from './output.js';
import { loadPlays } from './plays.js';
import { readResults } from './results.js';
import { barFor, compare, sampleSize } from './stats.js';
import { BET_STATUSES, BET_VERDICTS, DIRECTIONS, METRIC_TYPES, STAGES } from './vocab.js';

const ID = /^[a-z0-9][a-z0-9-]*$/;
const DAY = 86400000;
const WEEK = 7 * DAY;
const PLAY_HITS = { replies: 'replies', positive: 'positive', meetings: 'meetings' };
const PLACEHOLDER = /<[a-z][a-z0-9 ,'-]*>/i;

const betFile = (ws, id) => path.join(ws, 'bets', `${id}.yaml`);

export function loadBets(ws) {
  const dir = path.join(ws, 'bets');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f) && !f.startsWith('_')).sort().map((file) => {
    try {
      return { file: `bets/${file}`, spec: YAML.parse(fs.readFileSync(path.join(dir, file), 'utf8')) || {} };
    } catch (error) {
      return { file: `bets/${file}`, spec: {}, parseError: error.message.split('\n')[0] };
    }
  });
}

export function readBet(ws, id) {
  if (!id) fail('usage', 'Name the bet. Run gluely bets to see them.');
  const file = betFile(ws, id);
  if (!fs.existsSync(file)) fail('unknown_bet', `No bet "${id}".`, 'Run gluely bets to see them, or gluely bets new <id> to place one.');
  try {
    return YAML.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch (error) {
    return fail('bad_bet', `bets/${id}.yaml is not valid YAML: ${error.message.split('\n')[0]}`);
  }
}

function saveBet(ws, spec) {
  fs.mkdirSync(path.join(ws, 'bets'), { recursive: true });
  fs.writeFileSync(betFile(ws, spec.id), YAML.stringify(spec, { lineWidth: 100 }));
}

// The design is fixed when a bet starts. Changing the target after the data arrives is the
// oldest way to fool yourself, so the fingerprint of the design is kept and compared.
const DESIGN = ['hypothesis', 'segment', 'channel', 'metric', 'direction', 'baseline', 'target', 'min_sample', 'deadline'];
const designOf = (spec) => crypto.createHash('sha256').update(JSON.stringify(DESIGN.map((k) => spec[k] ?? null))).digest('hex').slice(0, 10);

// Weeks differ for reasons that have nothing to do with a bet, and a handful of tries is an
// anecdote. Whatever the formula says, no verdict comes from fewer than this.
export const floorFor = (type) => (type === 'count' ? 4 : 10);
const atLeast = (type, n) => (n === null ? null : Math.max(n, floorFor(type)));

const metricType = (spec) => (METRIC_TYPES.includes(spec.metric?.type) ? spec.metric.type : 'rate');
const fmt = (type, v) => (v === null || v === undefined ? 'unknown'
  : type === 'rate' ? `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%` : `${Number(v.toFixed(v < 10 ? 1 : 0))}`);

// The honest arithmetic before anything is spent: can this bet be answered at all?
export function planBet({ type = 'rate', baseline, target, pace, direction = 'up' }) {
  if (!METRIC_TYPES.includes(type)) fail('bad_type', `--type must be one of ${METRIC_TYPES.join(', ')}. rate is hits out of tries, count is hits per period.`);
  const base = readShare('baseline', baseline);
  const goal = readShare('target', target);
  if (base === null || goal === null) fail('usage', 'Usage: gluely bets plan --type rate --baseline 3% --target 8% [--pace 50]');
  if (type === 'rate' && (base > 1 || goal > 1)) fail('bad_number', 'A rate is a share of tries, so it is 100% at most. For "40 visitors a week" use --type count.');
  if (base === goal) fail('bad_number', 'The target equals the baseline, so there is nothing to tell apart.');
  if ((direction === 'down') !== (goal < base)) fail('bad_number', direction === 'down' ? 'With --direction down the target must be below the baseline.' : 'The target is below the baseline. If lower is better (churn, cost), add --direction down.');
  const needed = atLeast(type, sampleSize(type, base, goal));
  const perWeek = readNumber('pace', pace, { fallback: null });
  const weeks = perWeek ? Math.ceil(needed / perWeek) : null;
  const unit = type === 'rate' ? 'tries' : 'periods';
  const lift = base ? goal / base : null;
  const warnings = [];
  if (weeks !== null && weeks > 13) warnings.push(`At ${perWeek} ${unit} a week this takes ${weeks} weeks, more than a quarter. Pick a bigger lever, a busier channel, or a number that moves faster.`);
  if (lift !== null && lift < 1.3 && lift > 0.77) warnings.push('The target is within 30% of the baseline. Small differences need huge samples: bet on something that could double the number.');
  return {
    type, baseline: base, target: goal, direction,
    needed,
    unit,
    pace_per_week: perWeek,
    weeks,
    says: `About ${needed} ${unit} to tell ${fmt(type, goal)} from ${fmt(type, base)}, four times in five.${weeks ? ` At ${perWeek} a week, that is ${weeks} ${weeks === 1 ? 'week' : 'weeks'}.` : ''}${type === 'count' ? ' Count at least four periods whatever the arithmetic says: weeks differ for reasons that are not your bet.' : ''}`,
    warnings,
  };
}

export function newBet(ws, id, flags = {}) {
  if (!id || !ID.test(id)) fail('usage', 'Usage: gluely bets new <id> --segment <s> --channel <c> --metric <name> --baseline 3% --target 8%. Ids use lowercase letters, numbers and dashes.');
  if (fs.existsSync(betFile(ws, id))) fail('exists', `bets/${id}.yaml already exists.`, 'Pick another id, or edit the file.');
  const type = flags.type || 'rate';
  if (!METRIC_TYPES.includes(type)) fail('bad_type', `--type must be one of ${METRIC_TYPES.join(', ')}. rate is hits out of tries, count is hits per period.`);
  const direction = flags.direction || 'up';
  if (!DIRECTIONS.includes(direction)) fail('bad_direction', `--direction must be up or down. Use down when lower is better, such as churn.`);
  const stage = flags.stage || 'pipeline';
  if (!STAGES.includes(stage)) fail('bad_stage', `--stage must be one of ${STAGES.join(', ')}.`);
  const baseline = readShare('baseline', flags.baseline);
  const target = readShare('target', flags.target);
  const baseN = readNumber('baseline-n', flags['baseline-n'], { fallback: null });
  const baseHits = readNumber('baseline-hits', flags['baseline-hits'], { fallback: null });
  refuseNames([flags.hypothesis, flags.how, flags.why]);
  const ctx = betContext(ws);
  for (const [field, known, add] of [['segment', ctx.segments, 'segments'], ['channel', ctx.channels, 'channels']]) {
    if (flags[field] && !known.includes(flags[field])) {
      fail(`unknown_${field}`, `No ${field} "${flags[field]}" in context/${add}/.`, `${known.length ? `You have: ${known.join(', ')}. ` : ''}Add it first: gluely ${add} add ${flags[field]}`);
    }
  }

  const known = baseHits !== null && baseN ? baseHits / baseN : baseline;
  let needed = null;
  if (known !== null && target !== null && known !== target) {
    const raw = sampleSize(type, known, target, baseHits !== null && baseN ? { n: baseN } : {});
    needed = raw === Infinity ? null : atLeast(type, raw);
  }
  const spec = {
    id,
    status: 'draft',
    wild: flags.wild === true || flags.wild === 'true',
    hypothesis: flags.hypothesis || 'We believe <who> will <do what> when we <do what, where>, because <why>.',
    segment: flags.segment || null,
    persona: flags.persona || null,
    channel: flags.channel || null,
    stage,
    metric: {
      name: flags.metric || '<the one number this bet moves>',
      type,
      hit: flags.hit || (type === 'rate' ? '<what counts as one success>' : '<what you are counting>'),
      per: flags.per || (type === 'rate' ? '<what counts as one try>' : 'week'),
    },
    direction,
    baseline: baseHits !== null && baseN
      ? { hits: baseHits, n: baseN, source: flags['baseline-source'] || 'measured' }
      : { value: baseline, source: flags['baseline-source'] || (baseline === null ? null : 'a guess, until measured') },
    target,
    min_sample: readNumber('min-sample', flags['min-sample'], { fallback: needed, min: 1 }),
    deadline: flags.deadline ? readDay(flags.deadline, { flag: 'deadline', future: true }) : null,
    budget: readNumber('budget', flags.budget, { fallback: 0 }),
    how: {
      kind: flags.play ? 'play' : flags.automation ? 'automation' : 'manual',
      ...(flags.play ? { play: flags.play } : {}),
      ...(flags.automation ? { automation: flags.automation } : {}),
      steps: flags.how ? String(flags.how).split('|').map((s) => s.trim()).filter(Boolean) : [],
    },
    owner: flags.owner || null,
    ...(flags.idea ? { from_idea: flags.idea } : {}),
  };
  if (flags['from-play']) {
    if (!PLAY_HITS[flags['from-play']]) fail('bad_from_play', `--from-play must be one of ${Object.keys(PLAY_HITS).join(', ')}: which play result counts as a hit.`);
    spec.metric.from_play = flags['from-play'];
  }
  saveBet(ws, spec);
  const issues = validateBet({ file: `bets/${id}.yaml`, spec }, betContext(ws));
  return { file: `bets/${id}.yaml`, bet: spec, issues, next: issues.some((i) => i.level === 'error') ? `Fill the gaps in bets/${id}.yaml, then gluely bets start ${id}` : `gluely bets start ${id}` };
}

// Change a draft. Once a bet runs its design is fixed, so only a draft can be edited here.
export function setBet(ws, id, flags = {}) {
  const spec = readBet(ws, id);
  if (spec.status !== 'draft') fail('design_fixed', `${id} is ${spec.status}, so its design is fixed.`, `Close it and place a new bet (gluely bets new ${id}-2) if the design has to change. Notes and results still go in with gluely bets measure.`);
  refuseNames([flags.hypothesis, flags.how]);
  const ctx = betContext(ws);
  const changed = [];
  const put = (key, value) => { spec[key] = value; changed.push(key); };
  for (const [field, known, add] of [['segment', ctx.segments, 'segments'], ['channel', ctx.channels, 'channels'], ['persona', ctx.personas, 'personas']]) {
    if (flags[field] === undefined) continue;
    if (!known.includes(flags[field])) fail(`unknown_${field}`, `No ${field} "${flags[field]}" in context/${add}/.`, known.length ? `You have: ${known.join(', ')}.` : `Add it first.`);
    put(field, flags[field]);
  }
  if (flags.hypothesis !== undefined) put('hypothesis', String(flags.hypothesis));
  if (flags.stage !== undefined) { if (!STAGES.includes(flags.stage)) fail('bad_stage', `--stage must be one of ${STAGES.join(', ')}.`); put('stage', flags.stage); }
  if (flags.direction !== undefined) { if (!DIRECTIONS.includes(flags.direction)) fail('bad_direction', '--direction must be up or down.'); put('direction', flags.direction); }
  if (flags.type !== undefined && !METRIC_TYPES.includes(flags.type)) fail('bad_type', `--type must be one of ${METRIC_TYPES.join(', ')}.`);
  const metric = { ...(spec.metric || {}) };
  for (const [flag, key] of [['metric', 'name'], ['type', 'type'], ['hit', 'hit'], ['per', 'per']]) if (flags[flag] !== undefined) { metric[key] = String(flags[flag]); changed.push(`metric.${key}`); }
  spec.metric = metric;
  const hits = readNumber('baseline-hits', flags['baseline-hits'], { fallback: null });
  const n = readNumber('baseline-n', flags['baseline-n'], { fallback: null });
  const value = readShare('baseline', flags.baseline);
  if (hits !== null && n) put('baseline', { hits, n, source: flags['baseline-source'] || 'measured' });
  else if (value !== null) put('baseline', { value, source: flags['baseline-source'] || spec.baseline?.source || 'a guess, until measured' });
  else if (flags['baseline-source'] !== undefined) put('baseline', { ...(spec.baseline || {}), source: String(flags['baseline-source']) });
  const target = readShare('target', flags.target);
  if (target !== null) put('target', target);
  if (flags['min-sample'] !== undefined) put('min_sample', readNumber('min-sample', flags['min-sample'], { min: 1 }));
  else if ((value !== null || target !== null || (hits !== null && n)) && !(Number(spec.min_sample) > 0)) { const need = needOf(spec); if (need) put('min_sample', need); }
  if (flags.deadline !== undefined) put('deadline', readDay(flags.deadline, { flag: 'deadline', future: true }));
  if (flags.budget !== undefined) put('budget', readNumber('budget', flags.budget));
  if (flags.owner !== undefined) put('owner', String(flags.owner));
  if (flags.how !== undefined) put('how', { ...(spec.how || { kind: 'manual' }), steps: String(flags.how).split('|').map((s) => s.trim()).filter(Boolean) });
  if (flags.wild !== undefined) put('wild', flags.wild === true || flags.wild === 'true');
  if (!changed.length) fail('usage', `Usage: gluely bets set ${id} [--hypothesis "..."] [--segment s] [--channel c] [--metric name] [--type rate|count] [--hit "..."] [--per "..."] [--baseline 3%] [--target 8%] [--min-sample n] [--deadline YYYY-MM-DD] [--how "a | b"]`);
  saveBet(ws, spec);
  const issues = validateBet({ file: `bets/${id}.yaml`, spec }, ctx);
  return { bet: id, changed, issues, ready: !validateBet({ file: `bets/${id}.yaml`, spec }, ctx, true).some((i) => i.level === 'error'), next: `gluely bets start ${id}` };
}

export function betContext(ws) {
  return {
    segments: idsOf(ws, 'segment'),
    channels: idsOf(ws, 'channel'),
    personas: idsOf(ws, 'persona'),
    plays: loadPlays(ws).map((p) => p.spec.id).filter(Boolean),
  };
}

// strict: the bet is about to run, so gaps that were warnings become errors.
export function validateBet({ file, spec, parseError }, ctx, strict = spec?.status === 'running') {
  const issues = [];
  const add = (level, message) => issues.push({ level, file, message });
  const soft = strict ? 'error' : 'warn';
  if (parseError) { add('error', `not valid YAML: ${parseError}`); return issues; }
  if (!spec.id) add('error', 'missing "id"');
  else if (path.basename(file).replace(/\.ya?ml$/, '') !== spec.id) add('error', `id "${spec.id}" must match the file name`);
  if (!BET_STATUSES.includes(spec.status)) add('error', `status must be one of ${BET_STATUSES.join(', ')}`);

  if (!spec.hypothesis || PLACEHOLDER.test(spec.hypothesis)) add(soft, 'the hypothesis still has blanks. Write who, what you will do, what you expect, and why');
  if (!spec.segment) add(soft, 'names no segment: who is this bet about?');
  else if (!ctx.segments.includes(spec.segment)) add(soft, `segment "${spec.segment}" has no file in context/segments/. Add it: gluely segments add ${spec.segment}`);
  if (!spec.channel) add(soft, 'names no channel: where does this bet happen?');
  else if (!ctx.channels.includes(spec.channel)) add(soft, `channel "${spec.channel}" has no file in context/channels/. Add it: gluely channels add ${spec.channel}`);
  if (spec.persona && !ctx.personas.includes(spec.persona)) add('warn', `persona "${spec.persona}" has no file in context/personas/`);
  if (spec.stage && !STAGES.includes(spec.stage)) add('error', `stage must be one of ${STAGES.join(', ')}`);

  const m = spec.metric || {};
  if (!METRIC_TYPES.includes(m.type)) add('error', `metric.type must be one of ${METRIC_TYPES.join(', ')}`);
  if (!m.name || PLACEHOLDER.test(m.name)) add(soft, 'metric.name is blank: one bet moves one number');
  if (m.from_play && !PLAY_HITS[m.from_play]) add('error', `metric.from_play must be one of ${Object.keys(PLAY_HITS).join(', ')}`);
  if (m.from_play && !spec.how?.play) add('error', 'metric.from_play needs how.play: the play whose results count');
  if (spec.how?.play && !ctx.plays.includes(spec.how.play)) add(soft, `how.play "${spec.how.play}" has no file in plays/`);
  if (spec.direction && !DIRECTIONS.includes(spec.direction)) add('error', 'direction must be up or down');

  const b = spec.baseline || {};
  const measured = Number(b.n) > 0;
  const base = measured ? Number(b.hits) / Number(b.n) : b.value;
  if (measured && m.type === 'rate' && Number(b.hits) > Number(b.n)) add('error', 'baseline.hits is more than baseline.n');
  if (base === null || base === undefined || !Number.isFinite(Number(base))) add(soft, 'no baseline. Use your own number, even a guess, and say where it came from in baseline.source');
  else if (m.type === 'rate' && Number(base) > 1) add('error', 'a rate baseline is a share, so 1 at most. Write 0.03 for 3%');
  if (spec.target === null || spec.target === undefined) add(soft, 'no target: what number would make you double down?');
  else if (!Number.isFinite(Number(spec.target))) add('error', 'target must be a number');
  else if (m.type === 'rate' && Number(spec.target) > 1) add('error', 'a rate target is a share, so 1 at most. Write 0.08 for 8%');
  else if (Number.isFinite(Number(base))) {
    const down = spec.direction === 'down';
    if (Number(spec.target) === Number(base)) add('error', 'the target equals the baseline, so no result could prove anything');
    else if (down !== (Number(spec.target) < Number(base))) add('error', down ? 'direction is down, so the target must be below the baseline' : 'the target is below the baseline. If lower is better, set direction: down');
  }
  if (!(Number(spec.min_sample) > 0)) add(soft, 'no min_sample: how many tries before any verdict counts? gluely bets plan works it out');
  else if (METRIC_TYPES.includes(m.type) && Number(spec.min_sample) < floorFor(m.type)) add('warn', m.type === 'count' ? `min_sample is ${spec.min_sample}: fewer than four periods can't tell a bet from an ordinary good or bad week` : `min_sample is ${spec.min_sample}: fewer than ten tries is an anecdote, not a result`);
  if (!spec.deadline) add(soft, 'no deadline: a bet that cannot end is not a bet');
  else if (spec.status === 'draft' && String(spec.deadline).slice(0, 10) < today()) add('warn', `the deadline ${String(spec.deadline).slice(0, 10)} is already past. That is fine for writing down a campaign that already ran, and a mistake otherwise`);
  else if (Number.isNaN(Date.parse(`${String(spec.deadline).slice(0, 10)}T00:00:00Z`))) add('error', 'deadline must be a day like 2026-12-31');
  if (!measured && Number.isFinite(Number(base)) && !b.source) add('warn', 'baseline.source is empty: say whether this is measured or a guess');
  if (!measured && base !== null && base !== undefined && Number(base) === 0) add('warn', 'the baseline is zero, so one hit would beat it. This bet will be judged against its target alone');
  return issues;
}

export function startBet(ws, id, { by, started } = {}) {
  const spec = readBet(ws, id);
  if (spec.status === 'running') fail('already_running', `${id} is already running since ${spec.started || 'earlier'}.`);
  if (BET_VERDICTS.includes(spec.status)) fail('closed', `${id} is closed as ${spec.status}. Place a new bet instead of reopening an answered one.`, `gluely bets new ${id}-2`);
  const issues = validateBet({ file: `bets/${id}.yaml`, spec }, betContext(ws), true);
  const errors = issues.filter((i) => i.level === 'error');
  if (errors.length) fail('not_ready', `${id} can't start yet: ${errors.map((e) => e.message).join('; ')}.`, `Fill what is missing with gluely bets set ${id} --<field> <value> (gluely bets set --help lists the fields), then run gluely bets start ${id} again.`);
  spec.status = 'running';
  // --started back-dates a bet that already ran, so history written down later lands on the right days.
  spec.started = started ? readDay(started, { flag: 'started' }) : spec.started || today();
  spec.registered = { on: today(), design: designOf(spec) };
  saveBet(ws, spec);
  addEntry(ws, { kind: 'decision', area: 'bet', text: `Started bet ${id}: ${String(spec.hypothesis).trim()}`, by, source: by && by !== 'human' ? 'agent' : 'human' });
  return { bet: id, status: 'running', started: spec.started, issues, plan: needOf(spec), next: `gluely bets measure ${id} --n <tries> --hits <successes>` };
}

function needOf(spec) {
  const type = metricType(spec);
  const b = spec.baseline || {};
  const base = Number(b.n) > 0 ? Number(b.hits) / Number(b.n) : b.value;
  if (!Number.isFinite(Number(base)) || !Number.isFinite(Number(spec.target)) || Number(base) === Number(spec.target)) return null;
  const need = sampleSize(type, Number(base), Number(spec.target), Number(b.n) > 0 ? { n: Number(b.n) } : {});
  return need === Infinity ? null : atLeast(type, need);
}

export function measureBet(ws, id, flags = {}) {
  const spec = readBet(ws, id);
  if (spec.status === 'draft') fail('not_started', `${id} is still a draft.`, `Start it first, so its design is fixed before the data arrives: gluely bets start ${id}`);
  const type = metricType(spec);
  const arm = flags.arm || 'variant';
  if (!['variant', 'control'].includes(arm)) fail('usage', '--arm must be variant or control. Control is the same audience without the change.');
  const n = readNumber('n', flags.n, { fallback: null, whole: true });
  const hits = readNumber('hits', flags.hits, { fallback: null, whole: true });
  if (n === null || n <= 0 || hits === null) fail('usage', `Usage: gluely bets measure ${id} --n <${type === 'rate' ? 'tries' : `${spec.metric?.per || 'period'}s`}> --hits <${spec.metric?.hit || 'hits'}> [--spent n] [--value n] [--on YYYY-MM-DD] [--note "..."]. Both --n and --hits are needed, and --hits 0 is a real result.`);
  if (type === 'rate' && hits > n) fail('bad_number', `--hits can't be more than --n. ${id} measures a rate: hits out of tries.`);
  const on = readDay(flags.on);
  const warnings = [];
  const earlier = read(ws, 'measurements').filter((m) => m.bet === id);
  if (earlier.some((m) => m.on === on && (m.arm || 'variant') === arm)) warnings.push(`${id} already has a ${arm} measurement on ${on}. Measurements add up, so if this repeats that one, the day now counts twice.`);
  if (BET_VERDICTS.includes(spec.status)) warnings.push(`${id} is closed as ${spec.status}. This late result is kept, and gluely bets judge ${id} shows whether it changes the picture.`);
  if (spec.metric?.from_play) warnings.push(`${id} also counts results from play ${spec.how?.play}. Don't add the same touches here and with gluely results add.`);
  const entry = append(ws, 'measurements', {
    on, bet: id, arm, n, hits,
    spent: readNumber('spent', flags.spent),
    value: readNumber('value', flags.value),
    ...(flags.note ? { note: String(flags.note) } : {}),
  }, { by: flags.by, check: [flags.note] });
  const judged = judgeBet(ws, id);
  // A retry under the same --key wrote nothing, so there is no second batch to warn about.
  const again = request.duplicates.some((d) => d.id === entry.id);
  return { added: entry, ...judged, warnings: [...(again ? warnings.filter((w) => !/counts twice/.test(w)) : warnings), ...judged.warnings] };
}

// How many times the data could have been judged: one look per day of results from the day
// the minimum sample was reached. Closing on the first look is the honest way to run a bet.
function countLooks(ws, spec, minSample) {
  const days = new Map();
  for (const m of read(ws, 'measurements')) if (m.bet === spec.id && m.arm !== 'control') days.set(m.on, (days.get(m.on) || 0) + (m.n || 0));
  let total = 0;
  let looks = 0;
  for (const day of [...days.keys()].sort()) { total += days.get(day); if (total >= minSample) looks += 1; }
  return Math.max(1, looks);
}

// Everything measured for a bet, per arm. A linked play's results count as the variant.
function totalsFor(ws, spec) {
  const sum = () => ({ n: 0, hits: 0, spent: 0, value: 0, batches: 0, first: null, last: null });
  const arms = { variant: sum(), control: sum() };
  const add = (arm, row) => {
    const t = arms[arm];
    t.n += row.n || 0; t.hits += row.hits || 0; t.spent += row.spent || 0; t.value += row.value || 0; t.batches += 1;
    if (!t.first || row.on < t.first) t.first = row.on;
    if (!t.last || row.on > t.last) t.last = row.on;
  };
  for (const m of read(ws, 'measurements')) if (m.bet === spec.id) add(m.arm === 'control' ? 'control' : 'variant', m);
  const field = PLAY_HITS[spec.metric?.from_play];
  if (field && spec.how?.play) {
    for (const r of readResults(ws)) {
      if (r.play !== spec.how.play) continue;
      const on = r.on || String(r.at).slice(0, 10);
      if (spec.started && on < spec.started) continue;
      add('variant', { n: r.touches || 0, hits: r[field] || 0, spent: r.spent || 0, value: r.pipeline || 0, on });
    }
  }
  return arms;
}

export function judgeBet(ws, id, now = Date.now()) {
  const spec = readBet(ws, id);
  const type = metricType(spec);
  const direction = spec.direction === 'down' ? 'down' : 'up';
  const arms = totalsFor(ws, spec);
  const v = arms.variant;
  const control = arms.control.n > 0;
  const declared = spec.baseline || {};
  const baseline = control
    ? { hits: arms.control.hits, n: arms.control.n, source: 'the control arm of this bet' }
    : Number(declared.n) > 0
      ? { hits: Number(declared.hits) || 0, n: Number(declared.n), source: declared.source || 'measured' }
      : { value: Number.isFinite(Number(declared.value)) && declared.value !== null ? Number(declared.value) : null, source: declared.source || null };
  const target = Number.isFinite(Number(spec.target)) && spec.target !== null ? Number(spec.target) : null;
  const minSample = Math.max(Number(spec.min_sample) > 0 ? Number(spec.min_sample) : 1, floorFor(type));
  // A baseline of exactly zero is beaten by a single hit, so it proves nothing. The target is the bar instead.
  const zeroBase = !baseline.n && baseline.value === 0;
  const stats = v.n ? compare({ type, hits: v.hits, n: v.n, baseline: zeroBase ? { value: target } : baseline, target, direction }) : null;
  // One look per day of data once the minimum sample was reached.
  const looks = countLooks(ws, spec, minSample);
  const { win_at: WIN_AT, lose_at: LOSE_AT } = barFor(looks);
  const baseRate = baseline.n ? baseline.hits / baseline.n : baseline.value;

  const deadline = spec.deadline ? String(spec.deadline).slice(0, 10) : null;
  const pastDeadline = Boolean(deadline && today(now) > deadline);
  const daysLeft = deadline ? Math.ceil((Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today(now)}T00:00:00Z`)) / DAY) : null;
  const against = control ? { control: true } : baseline.n ? { n: baseline.n } : {};
  const rawNeed = baseRate !== null && target !== null && baseRate !== target ? sampleSize(type, baseRate, target, against) : null;
  const thinBaseline = rawNeed === Infinity;
  const needed = thinBaseline ? null : atLeast(type, rawNeed);
  const goal = Math.max(minSample, needed || 0);
  const left = Math.max(0, goal - v.n);
  // Pace comes from the days the data covers, so history written down later is not slowed by today's date.
  const span = v.first ? Math.max(WEEK, Date.parse(`${v.last}T00:00:00Z`) - Date.parse(`${v.first}T00:00:00Z`) + WEEK) : null;
  const pace = span ? v.n / (span / WEEK) : null;
  const weeksLeft = pace && left ? Math.ceil(left / pace) : left ? null : 0;

  const unit = type === 'rate' ? 'tries' : `${spec.metric?.per || 'period'}s`;
  const pct = (p) => (p > 0.995 ? 'more than 99%' : p < 0.005 ? 'under 1%' : `${Math.round(p * 100)}%`);
  const say = (verdict, recommend, why) => ({ verdict, recommend, why });
  const better = direction === 'down' ? 'lower than' : 'above';
  let judged;
  const pb = stats?.p_beats_baseline ?? null;
  const pt = stats?.p_hits_target ?? null;
  const bar = zeroBase ? `your target of ${fmt(type, target)} (the baseline is zero, so the target is the bar)` : `your baseline of ${fmt(type, baseRate)}`;
  if (!v.n) judged = say('no_data', 'measure', `Nothing measured yet. Add what happened: gluely bets measure ${id} --n <${unit}> --hits <n>.`);
  else if (pb === null) judged = say('no_baseline', 'decide', zeroBase ? 'The baseline is zero and there is no target, so there is nothing to judge against. Add a target to the bet file.' : 'There is no baseline to compare with, so the number stands alone. Add your own baseline to the bet file.');
  else if (v.n < minSample) {
    judged = pastDeadline
      ? say('inconclusive', 'decide', `The deadline (${deadline}) passed with ${v.n} of the ${minSample} ${unit} this bet needs. That is too few to say anything, whatever the rate looks like. Close it as inconclusive, or run it again with enough volume.`)
      : say('too_early', 'wait', `${v.n} of ${minSample} ${unit}. Under the minimum sample any verdict is noise, so keep going${weeksLeft ? `: about ${weeksLeft} more ${weeksLeft === 1 ? 'week' : 'weeks'} at this pace` : ''}.`);
  } else if (!zeroBase && pb >= WIN_AT && pt !== null && pt <= LOSE_AT) {
    judged = say('small_win', 'decide', `It beats ${bar} (${pct(pb)} sure), but the chance it reaches the target of ${fmt(type, target)} is ${pct(pt)}. A real but smaller win: decide whether it is worth the effort.`);
  } else if (pb >= WIN_AT) {
    judged = say('winning', 'double_down', `${pct(pb).replace(/^m/, 'M')} sure it is ${better} ${bar}.${zeroBase || pt === null ? '' : pt >= 0.5 ? ` More likely than not it reaches the target of ${fmt(type, target)}.` : ` It probably falls short of the target of ${fmt(type, target)} (${pct(pt)} chance), so decide whether a smaller win is still worth it.`}`);
  } else if (pb <= LOSE_AT) {
    judged = say('losing', 'kill', `The chance it is ${better} ${bar} is ${pct(pb)}. Stop and write down why.`);
  } else if (pt !== null && pt <= LOSE_AT) {
    judged = say('missing_target', 'kill', `It may beat the baseline (${pct(pb)} chance), but the chance it reaches the target of ${fmt(type, target)} is ${pct(pt)}. Kill it, unless the smaller win is worth the effort.`);
  } else if (pastDeadline) {
    judged = say('inconclusive', 'decide', `The deadline (${deadline}) has passed and the data can't tell this from ${bar} (${pct(pb)} chance it is better). Close it as inconclusive, or redesign it with a bigger lever.`);
  } else {
    judged = say('keep_going', 'wait', `${pct(pb)} chance it beats ${bar}: not enough to call.${left ? ` About ${left} more ${unit} would settle it${weeksLeft ? `, roughly ${weeksLeft} ${weeksLeft === 1 ? 'week' : 'weeks'} at this pace` : ''}.` : ' The sample is big enough, so the effect is probably small.'}`);
  }

  const warnings = [];
  const designChanged = Boolean(spec.registered?.design && spec.registered.design !== designOf(spec));
  // A verdict on a design that moved is only a suggestion to look, never to act.
  if (designChanged && ['double_down', 'kill'].includes(judged.recommend)) judged.recommend = 'decide';
  if (zeroBase && target !== null) warnings.push('The baseline is zero, so a single hit would beat it. This bet is judged against its target alone.');
  if (thinBaseline) warnings.push(`The baseline rests on ${baseline.n} ${unit}, too few for any sample to tell ${fmt(type, target)} from it. Measure more baseline, or run a control beside the bet with --arm control.`);
  if (Number(spec.min_sample) > 0 && Number(spec.min_sample) < floorFor(type)) warnings.push(`min_sample is ${spec.min_sample}, and no verdict comes from fewer than ${floorFor(type)} ${unit}. ${floorFor(type)} is used.`);
  if (looks > 1 && v.n >= minSample) warnings.push(`This is look ${looks} at the data since the minimum sample. Every look is another chance to be fooled by luck, so the bar is now ${(WIN_AT * 100).toFixed(1)}% instead of 95%.`);
  if (!control && !baseline.n && baseline.value !== null && !zeroBase) warnings.push(`The baseline of ${fmt(type, baseline.value)} is ${baseline.source || 'a number with no source'}, not a measurement. A win against a guess is weaker than it looks: measure a control with --arm control when you can.`);
  if (spec.status === 'running' && weeksLeft && daysLeft !== null && daysLeft >= 0 && weeksLeft * 7 > daysLeft) warnings.push(`At this pace it needs about ${weeksLeft} more weeks, but the deadline is in ${daysLeft} days. More volume, a bigger lever, or a later deadline.`);
  if (spec.status === 'running' && pastDeadline) warnings.push(`The deadline was ${deadline}. Close the bet: gluely bets close ${id} --verdict <won|lost|inconclusive> --why "<what you learned>".`);
  if (designChanged) warnings.push(`The design changed after the bet started on ${spec.registered.on}. Moving the hypothesis, baseline, target, sample or deadline once data is in makes any verdict weaker. If the change is real, close this bet and place a new one.`);
  if (spec.budget && v.spent > spec.budget) warnings.push(`Spent ${v.spent}, over the budget of ${spec.budget}.`);

  return {
    bet: id,
    status: spec.status,
    wild: Boolean(spec.wild),
    hypothesis: String(spec.hypothesis || '').trim(),
    segment: spec.segment || null,
    channel: spec.channel || null,
    stage: spec.stage || null,
    metric: { name: spec.metric?.name || null, type, hit: spec.metric?.hit || null, per: spec.metric?.per || null, direction },
    measured: { n: v.n, hits: v.hits, spent: v.spent, value: v.value, batches: v.batches, since: v.first, last: v.last },
    control: control ? { n: arms.control.n, hits: arms.control.hits } : null,
    rate: stats?.rate ?? null,
    could_be: stats?.could_be ?? null,
    baseline: { value: baseRate ?? null, measured: Boolean(baseline.n), source: baseline.source || null, ...(baseline.n ? { n: baseline.n } : {}) },
    target,
    p_beats_baseline: zeroBase ? null : stats?.p_beats_baseline ?? null,
    p_hits_target: stats?.p_hits_target ?? null,
    looks,
    win_at: WIN_AT,
    min_sample: minSample,
    needed_sample: needed,
    left,
    pace_per_week: pace === null ? null : Math.round(pace * 10) / 10,
    weeks_left: weeksLeft,
    deadline,
    days_left: daysLeft,
    cost: {
      per_hit: v.hits && v.spent ? v.spent / v.hits : null,
      value_per_spent: v.spent && v.value ? v.value / v.spent : null,
      budget: spec.budget || 0,
    },
    ...judged,
    closed: spec.verdict || null,
    warnings,
    decided_by: 'a person',
  };
}

export function closeBet(ws, id, { verdict, why, next, surprise, claims, by, person = false } = {}) {
  const spec = readBet(ws, id);
  if (!BET_VERDICTS.includes(verdict)) fail('usage', `Usage: gluely bets close ${id} --verdict <${BET_VERDICTS.join('|')}> --why "<what you learned>" [--next "<what you do now>"]`);
  if (!why) fail('usage', 'A closed bet needs --why: the lesson is the whole point, and a verdict with no reason teaches the next person nothing.');
  if (spec.status === 'draft') fail('not_started', `${id} never ran, so there is nothing to close.`, `Delete bets/${id}.yaml if you dropped the idea.`);
  if (BET_VERDICTS.includes(spec.status)) fail('closed', `${id} is already closed as ${spec.status}.`);
  refuseNames([why, next, surprise]);
  const judged = judgeBet(ws, id);
  const agrees = { won: ['winning', 'small_win'], lost: ['losing', 'missing_target', 'small_win'], inconclusive: ['inconclusive', 'keep_going', 'too_early', 'no_data', 'no_baseline'] }[verdict].includes(judged.verdict);
  // An agent may record a verdict the arithmetic supports, or a loss, or "we can't tell".
  // A win the numbers don't show goes into the playbook as something that works, so only a
  // person can call it, where an agent can't: in a terminal.
  if (verdict === 'won' && !agrees && !person) {
    fail('needs_a_person', `${id} can't be closed as won from here: the numbers say ${judged.verdict.replace(/_/g, ' ')}.`, `A person can overrule the numbers, in a terminal: gluely bets close ${id} --verdict won --why "<their reason>". Or close it as inconclusive, or keep measuring.`);
  }
  const warnings = [];
  if (!agrees) warnings.push(`You closed it as ${verdict}, while the numbers say ${judged.verdict.replace(/_/g, ' ')}. That is your call to make, and it is recorded as a call made against the numbers.`);
  spec.status = verdict;
  spec.verdict = {
    result: verdict,
    why,
    ...(surprise ? { surprise } : {}),
    ...(next ? { next } : {}),
    ...(asList(claims).length ? { claims_affected: asList(claims) } : {}),
    on: today(),
    by: by || 'human',
    numbers: { n: judged.measured.n, hits: judged.measured.hits, rate: judged.rate, baseline: judged.baseline.value, p_beats_baseline: judged.p_beats_baseline, spent: judged.measured.spent, value: judged.measured.value },
    math_said: judged.verdict,
    design_changed: Boolean(spec.registered?.design && spec.registered.design !== designOf(spec)),
    ...(agrees ? {} : { against_the_numbers: true }),
  };
  saveBet(ws, spec);
  const entry = addEntry(ws, { kind: 'decision', area: 'bet', text: `Closed bet ${id} as ${verdict}: ${why}`, ...(next ? { why: `Next: ${next}` } : {}), by, source: by && by !== 'human' ? 'agent' : 'human' });
  const then = verdict === 'won'
    ? `Make it repeatable: write it up as a play or gluely automations new, and raise the evidence on what it proved in context/. Then gluely playbook build.`
    : verdict === 'lost'
      ? 'A dead bet is an asset: the next brief reads it. Run gluely playbook build so nobody retries it blind.'
      : 'Decide whether a bigger lever deserves a new bet. Run gluely playbook build.';
  return { bet: id, status: verdict, verdict: spec.verdict, logged_as: entry.id, warnings, next: then };
}

// A closed bet can be reopened, with a reason. The old verdict is kept, never erased.
export function reopenBet(ws, id, { why, by } = {}) {
  const spec = readBet(ws, id);
  if (!BET_VERDICTS.includes(spec.status)) fail('bad_status', `${id} is ${spec.status}. Only a closed bet can be reopened.`);
  if (!why) fail('usage', `Usage: gluely bets reopen ${id} --why "<what changed>"`);
  refuseNames([why]);
  spec.previous_verdicts = [...(spec.previous_verdicts || []), { ...spec.verdict, reopened_on: today(), reopened_why: why }];
  delete spec.verdict;
  spec.status = 'running';
  saveBet(ws, spec);
  addEntry(ws, { kind: 'decision', area: 'bet', text: `Reopened bet ${id}`, why, by, source: by && by !== 'human' ? 'agent' : 'human' });
  return { bet: id, status: 'running', previous_verdicts: spec.previous_verdicts.length, next: `gluely bets judge ${id}` };
}

export function pauseBet(ws, id, { why, by } = {}) {
  const spec = readBet(ws, id);
  if (!['running', 'paused'].includes(spec.status)) fail('bad_status', `${id} is ${spec.status}. Only a running bet can pause, and only a paused one can resume.`);
  spec.status = spec.status === 'running' ? 'paused' : 'running';
  saveBet(ws, spec);
  addEntry(ws, { kind: 'decision', area: 'bet', text: `${spec.status === 'paused' ? 'Paused' : 'Resumed'} bet ${id}`, ...(why ? { why } : {}), by, source: by && by !== 'human' ? 'agent' : 'human' });
  return { bet: id, status: spec.status };
}

export function listBets(ws, { status, segment, channel } = {}) {
  const ctx = betContext(ws);
  const bets = loadBets(ws).map((b) => {
    const issues = validateBet(b, ctx);
    if (b.parseError || !b.spec.id || !fs.existsSync(betFile(ws, b.spec.id))) return { id: b.spec.id || b.file, file: b.file, status: 'unreadable', issues };
    const j = judgeBet(ws, b.spec.id);
    return {
      id: j.bet, file: b.file, status: j.status, wild: j.wild, segment: j.segment, channel: j.channel, stage: j.stage,
      metric: j.metric.name, metric_type: j.metric.type, per: j.metric.per, n: j.measured.n, hits: j.measured.hits, rate: j.rate, baseline: j.baseline.value, target: j.target,
      p_beats_baseline: j.p_beats_baseline, p_hits_target: j.p_hits_target, baseline_measured: j.baseline.measured, verdict: j.verdict, recommend: j.recommend, why: j.why, deadline: j.deadline, days_left: j.days_left,
      hypothesis: j.hypothesis, closed: j.closed, issues,
    };
  }).filter((b) => (!status || b.status === status) && (!segment || b.segment === segment) && (!channel || b.channel === channel));
  return { bets, issues: bets.flatMap((b) => b.issues) };
}
