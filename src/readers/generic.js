// The format for every tool Gluely has no reader for. An agent, or a person, describes a
// workflow, a table, a campaign or a run history in these shapes, and the same rules apply.
import { KINDS } from '../model.js';

export const FORMAT = {
  gluely: 1,
  workflows: [{
    name: 'Enrich new signups', tool: 'Make', active: true,
    steps: [
      { name: 'New signup', kind: 'trigger', trigger: 'webhook', webhook_auth: 'none' },
      { name: 'Find email', kind: 'enrich', tool: 'Hunter', job: 'email-find', on_error: 'continue' },
      { name: 'Skip unsubscribed', kind: 'filter', guards: true },
      { name: 'Add to sequence', kind: 'send', tool: 'Instantly' },
    ],
    edges: [['New signup', 'Find email'], ['Find email', 'Skip unsubscribed'], ['Skip unsubscribed', 'Add to sequence']],
    error_workflow: false,
  }],
  runs: [{ workflow: 'Enrich new signups', at: '2026-01-05T09:00:00Z', status: 'success', items_out: 12 }],
  campaigns: [{ name: 'Q1 founders', tool: 'Instantly', days: { '2026-01-05': { sent: 80, bounced: 1, replies: 4, positive: 1, unsubscribed: 0 } } }],
  notes: {
    kinds: KINDS,
    on_error: ['stop', 'continue', 'error_output'],
    guards: 'true on a step that checks an opt-out, suppression or customer list',
    status: ['success', 'error'],
  },
};

export const detect = (json) => (json && typeof json === 'object' && !Array.isArray(json) && Number(json.gluely) === 1 ? 'gluely format' : null);

const text = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback);

export function read(json) {
  const workflows = (json.workflows || []).map((w, i) => {
    const tool = text(w.tool, 'other');
    const name = text(w.name, `workflow ${i + 1}`);
    const steps = (w.steps || []).map((s, j) => ({
      name: text(s.name, `step ${j + 1}`),
      kind: KINDS.includes(s.kind) ? s.kind : 'other',
      tool: text(s.tool, tool), job: text(s.job, null),
      ...(s.trigger ? { trigger: String(s.trigger) } : {}), ...(s.webhook_auth ? { webhook_auth: String(s.webhook_auth) } : {}),
      disabled: s.disabled === true,
      on_error: ['continue', 'error_output'].includes(s.on_error) ? s.on_error : 'stop',
      guards: s.guards === true, secrets: [],
    }));
    const edges = (w.edges || []).map((e) => (Array.isArray(e) ? { from: e[0], to: e[1] } : { from: e.from, to: e.to, ...(e.error ? { error: true } : {}) }));
    const id = text(String(w.id ?? ''), name);
    return {
      key: `${tool.toLowerCase()}:${id}`, id, name, tool, active: typeof w.active === 'boolean' ? w.active : null,
      triggers: steps.filter((s) => s.kind === 'trigger' && !s.disabled).map((s) => s.trigger || 'event'),
      steps, edges, error_workflow: w.error_workflow === true, file: null,
    };
  });
  const byName = new Map(workflows.map((w) => [w.name, w.key]));
  const runs = (json.runs || []).map((r, i) => {
    const at = new Date(r.at);
    if (!r.workflow || Number.isNaN(at.getTime())) return null;
    return {
      workflow: byName.get(r.workflow) || `runs:${r.workflow}`, workflow_name: String(r.workflow), id: String(r.id ?? `${r.workflow}-${at.toISOString()}-${i}`), at: at.toISOString(),
      status: r.status === 'success' || r.status === 'error' ? r.status : 'other',
      ...(Number.isFinite(r.items_out) ? { items_out: r.items_out } : {}), ...(r.steps && typeof r.steps === 'object' ? { steps: r.steps } : {}),
    };
  }).filter(Boolean);
  const campaigns = (json.campaigns || []).filter((c) => c?.name && c.days).map((c) => ({
    key: `${text(c.tool, 'campaigns')}:${c.name}`, name: String(c.name), tool: text(c.tool, 'campaigns'),
    days: Object.fromEntries(Object.entries(c.days).map(([day, d]) => [day, {
      sent: Number(d.sent) || 0, bounced: Number(d.bounced) || 0, replies: Number(d.replies) || 0, positive: Number(d.positive) || 0, unsubscribed: Number(d.unsubscribed) || 0,
    }])),
  }));
  return { reader: 'gluely format', workflows, runs, campaigns, tables: [] };
}
