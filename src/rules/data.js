// What the data itself gives away: a column that went empty, and a campaign whose
// numbers moved further than its sample size can explain.
import { pct, wilson } from '../stats.js';

const DAY = 86400000;
const sum = (items, field) => items.reduce((total, item) => total + (item[field] || 0), 0);

function emptied(column) {
  const w = column.windows;
  // The most recent window, or the last two, against everything before them.
  for (const tail of [1, 2]) {
    if (w.length <= tail) continue;
    const recent = w.slice(-tail);
    const before = w.slice(0, -tail);
    const r = { rows: sum(recent, 'rows'), filled: sum(recent, 'filled'), from: recent[0].from };
    const b = { rows: sum(before, 'rows'), filled: sum(before, 'filled'), to: before[before.length - 1].to };
    if (r.rows >= 10 && b.rows >= 20 && b.filled / b.rows >= 0.6 && r.filled / r.rows <= 0.1) return { recent: r, before: b };
  }
  return null;
}

function windows(campaign) {
  const days = Object.entries(campaign.days).map(([day, d]) => ({ day, t: Date.parse(day), ...d })).filter((d) => !Number.isNaN(d.t)).sort((a, b) => a.t - b.t);
  if (!days.length) return null;
  const end = days[days.length - 1].t;
  const total = (items) => Object.fromEntries(['sent', 'bounced', 'replies', 'positive', 'unsubscribed'].map((f) => [f, sum(items, f)]));
  return {
    recent: total(days.filter((d) => d.t > end - 14 * DAY)),
    prior: total(days.filter((d) => d.t <= end - 14 * DAY && d.t > end - 42 * DAY)),
    until: days[days.length - 1].day,
  };
}

const campaigns = (stack, fn) => Object.values(stack.campaigns).flatMap((c) => {
  const w = windows(c);
  return w ? fn(c, w) : [];
});
const on = (c) => ({ campaign: c.key, name: c.name });

export const DATA_RULES = [
  {
    id: 'column-went-empty', title: 'A column went empty', severity: 'high', basis: 'fact',
    why: 'A column that was filled for weeks and is now blank means the step that fills it broke, and everything downstream is working from nothing.',
    check: (stack) => Object.values(stack.tables).flatMap((table) => table.columns.flatMap((column) => {
      const hit = emptied(column);
      if (!hit) return [];
      const { recent, before } = hit;
      return [{
        target: { table: table.key, name: table.name, column: column.name },
        evidence: `"${column.name}" was filled in ${before.filled} of ${before.rows} rows${before.to ? ` up to ${before.to}` : ''}, and in ${recent.filled} of the ${recent.rows} most recent${recent.from ? `, since ${recent.from}` : ''}.`,
        fix: { text: `Find the step that fills "${column.name}" and run it on one recent row. Then re-run it for the ${recent.rows - recent.filled} rows it missed.` },
      }];
    })),
  },
  {
    id: 'column-never-filled', title: 'A column has never held anything', severity: 'low', basis: 'fact',
    why: 'An always-empty column is either a broken step or leftover clutter, and it may cost credits per row.',
    check: (stack) => Object.values(stack.tables).filter((t) => t.rows >= 50).flatMap((table) => table.columns.filter((c) => c.filled === 0).map((column) => ({
      target: { table: table.key, name: table.name, column: column.name },
      evidence: `"${column.name}" is empty in all ${table.rows} rows.`,
      fix: { text: `Fix the step meant to fill "${column.name}", or delete the column.` },
    }))),
  },
  {
    id: 'bounces-high', title: 'Too many bounces', severity: 'high', basis: 'fact',
    why: 'Past about 3% bounced, mailbox providers start to distrust the sender, and every other campaign on that domain pays for it.',
    check: (stack) => campaigns(stack, (c, { recent, until }) => {
      const range = wilson(recent.bounced, recent.sent);
      if (recent.sent < 50 || range.low <= 0.03) return [];
      return [{
        target: on(c),
        evidence: `${recent.bounced} of ${recent.sent} sent in the 14 days to ${until} bounced. Even allowing for the sample, that is at least ${pct(range.low)}.`,
        fix: { text: 'Pause it, verify the list, and check where these addresses came from before sending again.' },
      }];
    }),
  },
  {
    id: 'replies-dried-up', title: 'Replies dried up', severity: 'medium', basis: 'fact',
    why: 'A drop bigger than the sample sizes can explain is real. With no replies at all, look at where the emails land before touching the copy.',
    check: (stack) => campaigns(stack, (c, { recent, prior, until }) => {
      if (recent.sent < 100) return [];
      const silent = recent.replies === 0;
      const fix = { text: silent ? 'Check inbox placement first: send to a seed inbox and see where it lands. Only then look at the copy.' : 'Compare what changed between the two periods: the list source, the sending domain, then the copy.' };
      if (prior.sent >= 100) {
        if (wilson(recent.replies, recent.sent).high >= wilson(prior.replies, prior.sent).low) return [];
        return [{
          target: on(c), severity: silent ? 'high' : 'medium', fix,
          evidence: `Replies went from ${prior.replies} of ${prior.sent} (${pct(prior.replies / prior.sent)}) to ${recent.replies} of ${recent.sent} (${pct(recent.replies / recent.sent)}) in the 14 days to ${until}. That is more than the sample sizes explain.`,
        }];
      }
      if (!silent || recent.sent < 150) return [];
      return [{ target: on(c), severity: 'medium', fix, evidence: `${recent.sent} sent in the 14 days to ${until} and not one reply.` }];
    }),
  },
  {
    id: 'unsubscribes-high', title: 'People are opting out fast', severity: 'medium', basis: 'fact',
    why: 'A high opt-out rate says the list or the reason for writing is wrong, and it also wears down the sending domain.',
    check: (stack) => campaigns(stack, (c, { recent, until }) => {
      const range = wilson(recent.unsubscribed, recent.sent);
      if (recent.sent < 100 || range.low <= 0.02) return [];
      return [{
        target: on(c),
        evidence: `${recent.unsubscribed} of ${recent.sent} sent in the 14 days to ${until} opted out, at least ${pct(range.low)} allowing for the sample.`,
        fix: { text: 'Look at who is on the list and why they are being written to now, before the wording.' },
      }];
    }),
  },
];
