// The creative roulette. Execution got cheap, so the scarce thing is a bet nobody else
// would place. A spin deals ten constraints built from your own segments and channels.
// Your agent (or you) answers each with an idea, however stupid. The one rule: a spin is
// not finished until at least one idea became a bet. Gluely deals and keeps score. It
// never writes the ideas, because it never calls a model.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { newBet } from './bets.js';
import { append, newId, read, readNumber } from './ledger.js';
import { listChannels, loadKind } from './market.js';
import { fail } from './output.js';
import { CHANNEL_KINDS, STAGES } from './vocab.js';
import { GLUELY_ROOT, loadConfig } from './workspace.js';

function wheel(ws) {
  const lib = YAML.parse(fs.readFileSync(path.join(GLUELY_ROOT, 'library', 'roulette.yaml'), 'utf8'));
  const own = loadConfig(ws).extensions?.twists || [];
  return { twists: [...lib.twists, ...own], formats: lib.formats };
}

// A small seeded generator, so a spin can be replayed and tested.
function rng(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, next) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

const events = (ws) => read(ws, 'ideas');
const RULES = [
  'Answer every slot with one idea, however stupid: gluely ideas add --spin <spin> --slot <n> --text "<idea>".',
  'Score each one from 1 to 10 with --impact, --confidence and --effort. Low confidence is expected here.',
  'Pick at least one and try it: gluely ideas promote <idea> --as <bet-id>. A spin with no bet is not finished.',
];

export function spin(ws, { n, seed, by } = {}) {
  const count = readNumber('n', n, { fallback: 10, min: 1, whole: true });
  if (count > 20) fail('bad_number', '--n is 20 at most. Ten is plenty: the point is to try one.');
  const { twists, formats } = wheel(ws);
  const segments = loadKind(ws, 'segment').map((s) => ({ id: s.id, name: s.name }));
  const channels = listChannels(ws).map((c) => ({ id: c.id, name: c.name }));
  const spins = events(ws).filter((e) => e.event === 'spin');
  // A spin nobody answered is still on the table. Deal it again instead of piling up empty ones.
  const answered = new Set(events(ws).filter((e) => e.event === 'idea' && e.spin).map((e) => e.spin));
  const empty = seed === undefined ? spins.filter((s) => !answered.has(s.id)).at(-1) : null;
  if (empty) {
    return { spin: empty.id, seed: empty.seed, slots: empty.slots, reused: true, rules: RULES, note: 'This spin has no ideas yet, so here it is again. Answer it, or pass --seed <any text> for a fresh one.' };
  }
  const used = seed ?? `${new Date().toISOString().slice(0, 10)}-${spins.length + 1}`;
  const next = rng(used);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const deck = shuffled(twists, next);
  const slots = Array.from({ length: count }, (_, i) => {
    const segment = segments.length ? pick(segments) : null;
    // Every third slot leaves your known channels on purpose.
    const fresh = !channels.length || i % 3 === 2;
    const channel = fresh ? null : pick(channels);
    const kind = fresh ? pick(CHANNEL_KINDS.filter((k) => k !== 'other')) : null;
    const twist = deck[i % deck.length];
    const where = channel ? channel.name : `a new ${kind} channel`;
    const stage = pick(STAGES);
    const format = pick(formats);
    return {
      slot: i + 1,
      segment: segment?.id || null,
      channel: channel?.id || null,
      ...(kind ? { new_channel_kind: kind } : {}),
      stage,
      format,
      twist,
      prompt: `For ${segment ? segment.name : 'your best-fit customer'}, on ${where}: ${twist} Shape it as ${format}.`,
    };
  });
  const row = append(ws, 'ideas', { id: newId('spin'), event: 'spin', seed: String(used), slots }, { by });
  return {
    spin: row.id,
    seed: row.seed,
    slots,
    rules: RULES,
    ...(segments.length && channels.length ? {} : { warning: 'No segments or channels in context/ yet, so the slots are generic. Add them (gluely segments add, gluely channels add) for sharper spins.' }),
  };
}

export function addIdea(ws, { text, spin: spinId, slot, segment, channel, impact, confidence, effort, by } = {}) {
  if (!text) fail('usage', 'Usage: gluely ideas add --text "<the idea>" [--spin <spin> --slot <n>] [--segment s] [--channel c] [--impact 1-10 --confidence 1-10 --effort 1-10]');
  let from = null;
  if (spinId) {
    const found = events(ws).find((e) => e.event === 'spin' && e.id === spinId);
    if (!found) fail('unknown_spin', `No spin "${spinId}".`, 'Run gluely roulette to see your spins.');
    from = found.slots.find((s) => String(s.slot) === String(slot)) || null;
    if (slot !== undefined && !from) fail('unknown_slot', `Spin ${spinId} has no slot ${slot}.`);
  }
  const score = (flag, value) => {
    const v = readNumber(flag, value, { fallback: null, min: 1 });
    if (v !== null && v > 10) fail('bad_number', `--${flag} is a score from 1 to 10.`);
    return v;
  };
  const i = score('impact', impact);
  const c = score('confidence', confidence);
  const e = score('effort', effort);
  const row = append(ws, 'ideas', {
    event: 'idea', text: String(text),
    ...(spinId ? { spin: spinId } : {}), ...(from ? { slot: from.slot, twist: from.twist, stage: from.stage } : {}),
    segment: segment || from?.segment || null,
    channel: channel || from?.channel || null,
    ...(i !== null ? { impact: i } : {}), ...(c !== null ? { confidence: c } : {}), ...(e !== null ? { effort: e } : {}),
    ...(i && c && e ? { ice: Math.round(((i * c) / e) * 10) / 10 } : {}),
  }, { by, check: [text] });
  return { added: row, next: `Try it: gluely ideas promote ${row.id} --as <bet-id>` };
}

function replay(ws) {
  const all = events(ws);
  const ideas = all.filter((e) => e.event === 'idea').map((e) => ({ ...e, state: 'open' }));
  for (const e of all.filter((x) => x.event === 'promoted' || x.event === 'dropped')) {
    const idea = ideas.find((i) => i.id === e.ref);
    if (idea) Object.assign(idea, { state: e.event, ...(e.bet ? { bet: e.bet } : {}), ...(e.why ? { why: e.why } : {}) });
  }
  return { spins: all.filter((e) => e.event === 'spin'), ideas };
}

// The backlog, best first. An idea without a score sorts last, not out.
export function listIdeas(ws, { state, spin: spinId } = {}) {
  const { ideas } = replay(ws);
  const chosen = ideas.filter((i) => (!state || i.state === state) && (!spinId || i.spin === spinId))
    .sort((a, b) => (b.ice ?? -1) - (a.ice ?? -1) || String(b.at).localeCompare(String(a.at)));
  return {
    total: chosen.length,
    ideas: chosen.map(({ id, text, state: s, spin: sp, slot, twist, segment, channel, impact, confidence, effort, ice, bet, why, by, at }) => ({
      id, text, state: s, ice: ice ?? null, impact: impact ?? null, confidence: confidence ?? null, effort: effort ?? null,
      segment, channel, spin: sp || null, slot: slot ?? null, twist: twist || null, bet: bet || null, ...(why ? { why } : {}), by, at,
    })),
    note: 'ice is impact times confidence divided by effort. It orders the backlog. It does not decide.',
  };
}

export function promoteIdea(ws, id, { as, by, ...betFlags } = {}) {
  const idea = replay(ws).ideas.find((i) => i.id === id);
  if (!idea) fail('unknown_idea', `No idea "${id}".`, 'Run gluely ideas to see them.');
  if (idea.state !== 'open') fail('already_closed', `${id} is already ${idea.state}${idea.bet ? ` as bet ${idea.bet}` : ''}.`);
  if (!as) fail('usage', `Usage: gluely ideas promote ${id} --as <bet-id> [--metric ... --baseline ... --target ... --deadline ...]`);
  const made = newBet(ws, as, {
    hypothesis: `The idea: ${idea.text.replace(/\.$/, '')}. We believe <who> will <do what>, because <why>.`,
    segment: idea.segment, channel: idea.channel, ...(idea.stage ? { stage: idea.stage } : {}), wild: true, idea: id, ...betFlags,
  });
  append(ws, 'ideas', { event: 'promoted', ref: id, bet: as }, { by });
  return { idea: id, bet: as, file: made.file, issues: made.issues, next: `Wild bets stay small. Fill the gaps with gluely bets set ${as} --hypothesis "We believe ..." --channel <c> --metric <name> --baseline 10% --target 40% --deadline <YYYY-MM-DD>, then gluely bets start ${as}` };
}

export function dropIdea(ws, id, { why, by } = {}) {
  const idea = replay(ws).ideas.find((i) => i.id === id);
  if (!idea) fail('unknown_idea', `No idea "${id}".`);
  if (idea.state !== 'open') fail('already_closed', `${id} is already ${idea.state}.`);
  if (!why) fail('usage', `Usage: gluely ideas drop ${id} --why "<reason>"`);
  append(ws, 'ideas', { event: 'dropped', ref: id, why }, { by, check: [why] });
  return { idea: id, state: 'dropped', why };
}

// The scoreboard for the wheel itself: is it only producing lists, or bets too?
export function rouletteStatus(ws) {
  const { spins, ideas } = replay(ws);
  const rows = spins.map((s) => {
    const mine = ideas.filter((i) => i.spin === s.id);
    const tried = mine.filter((i) => i.state === 'promoted');
    return { spin: s.id, at: s.at, slots: s.slots.length, ideas: mine.length, tried: tried.length, bets: tried.map((i) => i.bet), finished: tried.length > 0 };
  }).reverse();
  return {
    spins: rows,
    ideas: ideas.length,
    open: ideas.filter((i) => i.state === 'open').length,
    tried: ideas.filter((i) => i.state === 'promoted').length,
    dropped: ideas.filter((i) => i.state === 'dropped').length,
    unfinished: rows.filter((r) => !r.finished).map((r) => r.spin),
    rule: 'A spin is finished when at least one of its ideas became a bet.',
  };
}
