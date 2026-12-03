// One model for every stack. A reader turns a tool's export into these shapes, and the
// rules only ever look at these shapes, so a rule written once works for every tool.
//
//   workflow  { key, id, name, tool, active, triggers[], steps[], edges[], error_workflow, file }
//   step      { name, kind, tool, job, disabled, on_error, guards, secrets[], webhook_auth }
//   edge      { from, to, error }
//   run       { id, at, status, items_out, steps: { name: items } }
//   table     { key, name, rows, date_column, columns: [{ name, filled, windows[] }] }
//   campaign  { key, name, tool, days: { 'YYYY-MM-DD': { sent, bounced, replies, positive, unsubscribed } } }

export const KINDS = [
  'trigger', 'source', 'enrich', 'filter', 'branch', 'dedupe', 'approve', 'ai', 'transform',
  'send', 'draft', 'crm_write', 'store_write', 'notify', 'http', 'wait', 'other',
];

// Steps that change something outside the workflow. If one of these fails quietly, it matters.
export const ACTS = ['send', 'crm_write', 'store_write', 'enrich', 'http'];
// Steps where enriched data ends up somewhere a person or a system keeps it.
export const LANDS = ['send', 'draft', 'crm_write', 'store_write', 'notify', 'approve'];
export const CHECKS = ['filter', 'branch', 'dedupe', 'approve'];

export const emptyStack = () => ({ workflows: {}, runs: {}, runs_as_of: {}, tables: {}, campaigns: {}, mapped: [] });

// Walks a workflow's edges. Disabled steps pass rows through, as they do in the tools.
export function graph(wf) {
  const next = new Map(wf.steps.map((s) => [s.name, []]));
  const prev = new Map(wf.steps.map((s) => [s.name, []]));
  for (const edge of wf.edges) {
    if (!next.has(edge.from) || !prev.has(edge.to)) continue;
    next.get(edge.from).push(edge.to);
    prev.get(edge.to).push(edge.from);
  }
  const byName = new Map(wf.steps.map((s) => [s.name, s]));
  const walk = (start, map) => {
    const seen = new Set();
    const queue = [...(map.get(start) || [])];
    while (queue.length) {
      const name = queue.shift();
      if (seen.has(name) || name === start) continue;
      seen.add(name);
      queue.push(...(map.get(name) || []));
    }
    return [...seen].map((name) => byName.get(name));
  };
  const live = (steps) => steps.filter((s) => !s.disabled);
  return {
    step: (name) => byName.get(name),
    upstream: (name) => live(walk(name, prev)),
    downstream: (name) => live(walk(name, next)),
    connected: (name) => (prev.get(name) || []).length > 0 && (next.get(name) || []).length > 0,
    // Is there a live step matching `test` on a path from a to b?
    between: (a, b, test) => {
      const after = new Set(walk(a, next).map((s) => s.name));
      return live(walk(b, prev)).some((s) => after.has(s.name) && test(s));
    },
  };
}

export const liveSteps = (wf) => wf.steps.filter((s) => !s.disabled);
export const isActive = (wf) => wf.active !== false;
