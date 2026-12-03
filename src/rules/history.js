// What a run history gives away: the workflow that stopped, the one that keeps failing,
// and the one that still runs green and produces nothing.
import { graph } from '../model.js';
import { ago, median, pct, wilson } from '../stats.js';

const HOUR = 3600000;

function histories(stack, now) {
  return Object.entries(stack.runs).flatMap(([key, bucket]) => {
    const wf = stack.workflows[key];
    if (wf && wf.active === false) return [];
    const runs = Object.values(bucket).filter((r) => !Number.isNaN(Date.parse(r.at))).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (!runs.length) return [];
    return [{ key, wf, runs, name: wf?.name || runs[runs.length - 1].name || key, asOf: Date.parse(stack.runs_as_of[key]) || now }];
  });
}

const at = (h, step) => ({ workflow: h.key, name: h.name, ...(step ? { step } : {}) });

// Of the steps that went from something to nothing, the one furthest upstream is where it broke.
function firstEmptyStep(h, recent, earlier) {
  const names = Object.keys(recent[recent.length - 1].steps || {});
  const dead = names.filter((name) =>
    recent.every((r) => r.steps && r.steps[name] === 0) && median(earlier.filter((r) => r.steps && name in r.steps).map((r) => r.steps[name])) > 0);
  if (!dead.length) return null;
  if (!h.wf) return dead[0];
  const g = graph(h.wf);
  return dead.find((name) => !g.upstream(name).some((s) => dead.includes(s.name))) || dead[0];
}

export const HISTORY_RULES = [
  {
    id: 'runs-empty', title: 'It runs without error and produces nothing', severity: 'high', basis: 'fact',
    why: 'This is the failure nobody gets paged for: every run is green, and no rows have come out for days.',
    check: (stack, { now }) => histories(stack, now).flatMap((h) => {
      const counted = h.runs.filter((r) => r.status === 'success' && typeof r.items_out === 'number');
      let streak = 0;
      while (streak < counted.length && counted[counted.length - 1 - streak].items_out === 0) streak++;
      const earlier = counted.slice(0, counted.length - streak);
      const usual = median(earlier.map((r) => r.items_out));
      if (streak < 3 || earlier.length < 5 || usual <= 0) return [];
      const recent = counted.slice(-streak);
      const step = firstEmptyStep(h, recent, earlier);
      // The run history says where it went empty. The workflow says how that could stay green.
      const swallows = step && h.wf?.steps.find((s) => s.name === step)?.on_error === 'continue';
      return [{
        target: at(h, step),
        key: '',
        evidence: `${streak} runs in a row since ${recent[0].at.slice(0, 10)} finished without error and produced nothing. Before that it produced about ${Math.round(usual)} per run.${step ? ` The first step to go empty is "${step}".` : ''}${swallows ? ` "${step}" is set to continue when it fails, so it has most likely been failing the whole time.` : ''}`,
        fix: { text: swallows
          ? `Open the last run and read the error on "${step}": it is there, the run just did not stop for it. An expired key or a used-up quota is the usual cause.`
          : `Open the last run${step ? ` and look at "${step}"` : ''}. An expired key, a renamed field and an empty source all look like this, and Gluely can't see which.` },
      }];
    }),
  },
  {
    id: 'runs-failing', title: 'It keeps failing', severity: 'medium', basis: 'fact',
    why: 'A few failures are noise. A failure rate that holds up against the sample size is a broken workflow.',
    check: (stack, { now }) => histories(stack, now).flatMap((h) => {
      const recent = h.runs.filter((r) => r.status === 'success' || r.status === 'error').slice(-20);
      const errors = recent.filter((r) => r.status === 'error').length;
      const range = wilson(errors, recent.length);
      if (recent.length < 5 || range.low <= 0.2) return [];
      const down = recent.slice(-3).every((r) => r.status === 'error');
      return [{
        target: at(h),
        severity: down ? 'high' : 'medium',
        evidence: `${errors} of the last ${recent.length} runs failed${down ? ', including the last three' : ''}. Even allowing for the small sample, that is at least ${pct(range.low)}.`,
        fix: { text: 'Open the most recent failed run and read its error. If it fails the same way each time, the fix belongs in the workflow, not in a retry.' },
      }];
    }),
  },
  {
    id: 'stopped-running', title: 'It stopped running', severity: 'high', basis: 'heuristic',
    why: 'A schedule that quietly stops is invisible: no run means no error.',
    check: (stack, { now }) => histories(stack, now).flatMap((h) => {
      if (h.runs.length < 6) return [];
      const times = h.runs.slice(-31).map((r) => Date.parse(r.at));
      const usual = median(times.slice(1).map((t, i) => t - times[i]));
      const quiet = h.asOf - times[times.length - 1];
      if (usual <= 0 || quiet <= 4 * usual || quiet <= 2 * HOUR) return [];
      return [{
        target: at(h),
        evidence: `It ran about every ${ago(usual)}, and its last run was ${ago(quiet)} before this history was exported.`,
        fix: { text: 'Check that it is still switched on and that its trigger still fires. If you stopped it on purpose, dismiss this.' },
      }];
    }),
  },
];
