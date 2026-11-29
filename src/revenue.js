// The revenue ledger: what every bet is finally for. One row when a deal opens, is won or
// lost, grows, shrinks or churns, each naming the segment, channel and bet it came from,
// so a channel can be judged by money and not only by replies.
import { append, read, readDay, readNumber } from './ledger.js';
import { idsOf } from './market.js';
import { fail } from './output.js';
import { REVENUE_PERIODS, REVENUE_TYPES } from './vocab.js';

// One comparable number per row: what it is worth over a year.
const yearly = (r) => (r.period === 'monthly' ? r.amount * 12 : r.amount);
const SIGN = { won: 1, expansion: 1, contraction: -1, churn: -1 };

const TYPE_ALIAS = { churned: 'churn', closed_won: 'won', win: 'won', closed_lost: 'lost', loss: 'lost', open: 'pipeline', opportunity: 'pipeline', upsell: 'expansion', upgrade: 'expansion', downgrade: 'contraction' };

export function addRevenue(ws, input = {}) {
  const flags = { ...input, type: TYPE_ALIAS[String(input.type || '').toLowerCase().replace(/[ -]/g, '_')] || input.type };
  if (flags.type && !REVENUE_TYPES.includes(flags.type)) fail('bad_type', `--type "${flags.type}" is not one of ${REVENUE_TYPES.join(', ')}.`);
  if (!REVENUE_TYPES.includes(flags.type)) fail('usage', `Usage: gluely revenue add --type <${REVENUE_TYPES.join('|')}> --account <alias> --amount <n> [--period once|monthly|yearly] [--segment s] [--channel c] [--bet b] [--competitor id] [--customers n] [--why "..."] [--on YYYY-MM-DD]`);
  if (!flags.account) fail('usage', 'A revenue row needs --account: a name or alias for the customer, so later rows about the same one line up.');
  const period = flags.period || 'once';
  if (!REVENUE_PERIODS.includes(period)) fail('bad_period', `--period must be one of ${REVENUE_PERIODS.join(', ')}.`);
  const amount = readNumber('amount', flags.amount, { fallback: null });
  if (amount === null && flags.type !== 'lost') fail('usage', '--amount is required, in your own currency. Use the size of the deal, or of the change for expansion, contraction and churn.');
  if (flags.type === 'lost' && !flags.why) fail('usage', 'A lost deal needs --why. Lost reasons are the cheapest research you will ever get.');
  const warnings = [];
  // Later rows about the same account keep its segment, channel and bet unless told otherwise.
  const earlier = read(ws, 'revenue').filter((r) => r.account === String(flags.account)).at(-1);
  const inherited = [];
  for (const field of ['segment', 'channel', 'bet']) if (!flags[field] && earlier?.[field]) { flags[field] = earlier[field]; inherited.push(field); }
  if (inherited.length) warnings.push(`Took ${inherited.join(', ')} from the earlier row for ${flags.account} (${earlier.id}).`);
  if (flags.type === 'lost' && !flags.competitor) warnings.push('No --competitor: who or what did they pick instead? Doing nothing counts (add it as a status_quo competitor).');
  for (const [field, kind] of [['segment', 'segment'], ['channel', 'channel'], ['competitor', 'competitor']]) {
    if (flags[field] && !idsOf(ws, kind).includes(flags[field])) warnings.push(`${field} "${flags[field]}" has no file in context/${kind}s/ yet.`);
  }
  if (!flags.channel) warnings.push('No --channel, so this money cannot be credited to any channel.');
  if (!flags.segment) warnings.push('No --segment, so this money cannot be credited to any segment.');
  const entry = append(ws, 'revenue', {
    on: readDay(flags.on),
    type: flags.type,
    account: String(flags.account),
    amount: amount ?? 0,
    period,
    ...Object.fromEntries(['segment', 'channel', 'bet', 'play', 'persona', 'competitor'].filter((f) => flags[f]).map((f) => [f, String(flags[f])])),
    ...(flags.customers !== undefined ? { customers: readNumber('customers', flags.customers, { min: 1, whole: true }) } : {}),
    ...(flags.why ? { why: String(flags.why) } : {}),
  }, { by: flags.by, check: [flags.why, flags.account] });
  return { added: entry, warnings };
}

function roll(rows) {
  const won = rows.filter((r) => r.type === 'won');
  const lost = rows.filter((r) => r.type === 'lost');
  const sum = (type) => rows.filter((r) => r.type === type).reduce((a, r) => a + yearly(r), 0);
  // A row may stand for a whole cohort (--customers 40), so people are counted, not rows.
  const heads = (list) => list.reduce((a, r) => a + (r.customers || 1), 0);
  const monthly = (type) => rows.filter((r) => r.type === type && r.period === 'monthly').reduce((a, r) => a + r.amount, 0);
  return {
    won: heads(won),
    lost: heads(lost),
    win_rate: won.length + lost.length ? heads(won) / (heads(won) + heads(lost)) : null,
    mrr: Math.round((monthly('won') + monthly('expansion') - monthly('contraction') - monthly('churn')) * 100) / 100,
    churned_customers: heads(rows.filter((r) => r.type === 'churn')),
    won_value: sum('won'),
    open_pipeline: openPipeline(rows),
    net_value: rows.reduce((a, r) => a + (SIGN[r.type] || 0) * yearly(r), 0),
    churned_value: sum('churn'),
  };
}

// Pipeline that was opened and neither won nor lost since.
function openPipeline(rows) {
  const closed = new Set(rows.filter((r) => r.type === 'won' || r.type === 'lost').map((r) => r.account));
  return rows.filter((r) => r.type === 'pipeline' && !closed.has(r.account)).reduce((a, r) => a + yearly(r), 0);
}

export function revenueReport(ws, { since } = {}) {
  const rows = read(ws, 'revenue').filter((r) => !since || r.on >= since);
  const by = (field) => {
    const groups = {};
    for (const r of rows) (groups[r[field] || 'unassigned'] ||= []).push(r);
    return Object.entries(groups).map(([id, list]) => ({ id, ...roll(list) })).sort((a, b) => b.won_value - a.won_value || b.won - a.won);
  };
  const lostWhy = rows.filter((r) => r.type === 'lost' || r.type === 'churn').map(({ id, on, type, account, why, competitor, segment, channel }) => ({ id, on, type, account, why: why || null, competitor: competitor || null, segment: segment || null, channel: channel || null }));
  return {
    rows: rows.length,
    since: rows.map((r) => r.on).sort()[0] || null,
    totals: roll(rows),
    by_channel: by('channel'),
    by_segment: by('segment'),
    by_bet: by('bet').filter((g) => g.id !== 'unassigned'),
    by_competitor: by('competitor').filter((g) => g.id !== 'unassigned').map(({ id, won, lost, churned_customers }) => ({ id, won_against: won, lost_to: lost + churned_customers })),
    lost_and_churned: lostWhy.slice(-20).reverse(),
    note: 'Values are per year: a monthly amount counts twelve times, a one-off or yearly amount once. mrr adds up the monthly rows: won and expansion, minus contraction and churn. A row with --customers stands for that many people. With a handful of deals a win rate is a story, not a statistic.',
  };
}

export const revenueFor = (ws, field, id) => roll(read(ws, 'revenue').filter((r) => r[field] === id));
