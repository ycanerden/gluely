// Writes the example stack for Acme, a company that does not exist. Every fault in it is
// planted on purpose, and nothing here is random, so the audit of it never changes.
//   node examples/make.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'acme');
const write = (name, value) => fs.writeFileSync(path.join(out, name), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
const node = (name, type, parameters = {}, extra = {}) => ({ id: name.toLowerCase().replace(/\W+/g, '-'), name, type, typeVersion: 1, position: [0, 0], parameters, ...extra });
const wire = (...targets) => ({ main: targets.map((t) => (t ? [t].flat().map((n) => ({ node: n, type: 'main', index: 0 })) : [])) });
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const EXPORTED = Date.parse('2026-01-31T09:00:00Z');

// 1. The workflow with everything wrong in it.
write('enrich-new-signups.json', {
  id: 'wf_enrich', name: 'Enrich new signups', active: true, settings: {},
  nodes: [
    node('New signup', 'n8n-nodes-base.webhook', { path: 'new-signup', httpMethod: 'POST' }),
    node('Find email', 'n8n-nodes-base.httpRequest', { method: 'GET', url: '=https://api.hunter.io/v2/email-finder?domain={{ $json.domain }}&api_key=acme_fake_key_0123456789abcdef' }, { continueOnFail: true }),
    node('Find email again', 'n8n-nodes-base.httpRequest', { method: 'POST', url: 'https://api.prospeo.io/email-finder', authentication: 'genericCredentialType' }, { credentials: { httpHeaderAuth: { id: '7', name: 'Prospeo' } } }),
    node('Skip opted out', 'n8n-nodes-base.if', { conditions: { conditions: [{ leftValue: '={{ $json.unsubscribed }}', operator: { type: 'boolean', operation: 'false' } }] } }, { disabled: true }),
    node('Fits ICP', 'n8n-nodes-base.if', { conditions: { conditions: [{ leftValue: '={{ $json.employees }}', rightValue: 10, operator: { type: 'number', operation: 'gte' } }] } }),
    node('Write opener', '@n8n/n8n-nodes-langchain.openAi', { resource: 'text', operation: 'message', prompt: 'Write one opening line for this person.' }),
    node('Add to sequence', 'n8n-nodes-base.httpRequest', { method: 'POST', url: 'https://api.instantly.ai/api/v2/leads', authentication: 'genericCredentialType' }, { credentials: { httpHeaderAuth: { id: '9', name: 'Instantly' } } }),
    node('Look up company', 'n8n-nodes-base.httpRequest', { method: 'GET', url: '=https://company.clearbit.com/v2/companies/find?domain={{ $json.domain }}', authentication: 'genericCredentialType' }),
    node('Tidy fields', 'n8n-nodes-base.set', { assignments: {} }),
  ],
  connections: {
    'New signup': wire('Find email'), 'Find email': wire('Find email again'), 'Find email again': wire('Skip opted out'), 'Skip opted out': wire('Fits ICP'),
    'Fits ICP': wire('Write opener', 'Look up company'), 'Write opener': wire('Add to sequence'), 'Look up company': wire('Tidy fields'),
  },
});

// 2. Two workflows with nothing wrong, so the audit has to stay quiet about them.
write('weekly-pipeline-digest.json', {
  id: 'wf_digest', name: 'Weekly pipeline digest', active: true, settings: { errorWorkflow: 'wf_alerts' },
  nodes: [
    node('Every Monday', 'n8n-nodes-base.scheduleTrigger', { rule: { interval: [{ field: 'weeks' }] } }),
    node('Open deals', 'n8n-nodes-base.hubspot', { resource: 'deal', operation: 'getAll' }),
    node('Any open', 'n8n-nodes-base.if', {}),
    node('Post digest', 'n8n-nodes-base.slack', { resource: 'message', operation: 'post' }),
  ],
  connections: { 'Every Monday': wire('Open deals'), 'Open deals': wire('Any open'), 'Any open': wire('Post digest') },
});
write('sync-replies-to-crm.json', {
  id: 'wf_replies', name: 'Sync replies to CRM', active: true, settings: {},
  nodes: [
    node('Every hour', 'n8n-nodes-base.scheduleTrigger', { rule: { interval: [{ field: 'hours' }] } }),
    node('New replies', 'n8n-nodes-base.httpRequest', { method: 'GET', url: 'https://api.instantly.ai/api/v2/emails', authentication: 'genericCredentialType' }),
    node('Skip unsubscribed', 'n8n-nodes-base.filter', {}),
    node('Update contact', 'n8n-nodes-base.hubspot', { resource: 'contact', operation: 'upsert' }, { onError: 'continueErrorOutput' }),
    node('Tell ops', 'n8n-nodes-base.slack', { resource: 'message', operation: 'post' }),
  ],
  connections: { 'Every hour': wire('New replies'), 'New replies': wire('Skip unsubscribed'), 'Skip unsubscribed': wire('Update contact'), 'Update contact': wire(null, 'Tell ops') },
});

// 3. A run history. Enrichment keeps running green and has produced nothing since 27 January.
// The reply sync stopped. Lead scoring fails most of the time, and its workflow was never exported.
const items = (n) => [Array.from({ length: n }, () => ({ json: {} }))];
const step = (n) => [{ executionTime: 40, data: { main: items(n) } }];
const runs = [];
const run = (workflowId, name, t, status, data) => runs.push({ id: String(runs.length + 1), workflowId, workflowData: { id: workflowId, name }, mode: 'trigger', status, finished: status === 'success', startedAt: iso(t), stoppedAt: iso(t + 4000), ...(data ? { data } : {}) });
const BROKE = Date.parse('2026-01-27T06:00:00Z');
for (let t = Date.parse('2026-01-25T09:00:00Z'), i = 0; t < EXPORTED; t += HOUR, i++) {
  const n = 2 + (i % 3);
  const found = t < BROKE ? n : 0;
  const fits = Math.min(found, 1 + (i % 2));
  run('wf_enrich', 'Enrich new signups', t, 'success', { resultData: {
    lastNodeExecuted: 'Add to sequence',
    runData: { 'New signup': step(n), 'Find email': step(found), 'Find email again': step(found), 'Fits ICP': step(found), 'Write opener': step(fits), 'Add to sequence': step(fits) },
  } });
}
for (let t = Date.parse('2026-01-24T09:00:00Z'); t <= Date.parse('2026-01-27T22:00:00Z'); t += HOUR) run('wf_replies', 'Sync replies to CRM', t, 'success');
for (let w = 5; w >= 0; w--) run('wf_digest', 'Weekly pipeline digest', Date.parse('2026-01-26T08:00:00Z') - w * 7 * 24 * HOUR, 'success');
for (let t = Date.parse('2026-01-29T16:00:00Z'), i = 0; t < EXPORTED; t += 2 * HOUR, i++) run('wf_score', 'Score inbound leads', t, i % 5 < 2 && i < 17 ? 'success' : 'error');
// One run per line keeps the file small enough to read in a diff.
const ordered = runs.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
write('executions.json', `{"data":[\n${ordered.map((r) => JSON.stringify(r)).join(',\n')}\n],"nextCursor":null}\n`);

// 4. A table whose email column went empty on the same day, and a phone column nobody ever filled.
const rows = ['company,domain,created_at,work_email,linkedin_url,phone'];
for (let i = 0; i < 120; i++) {
  const t = Date.parse('2026-01-01T10:00:00Z') + Math.floor(i / 4) * 24 * HOUR + (i % 4) * HOUR;
  const id = String(i + 1).padStart(3, '0');
  const email = t < Date.parse('2026-01-25T00:00:00Z') && i % 7 !== 0 ? `hello@company${id}.example` : '';
  rows.push(`Company ${id},company${id}.example,${iso(t)},${email},${i % 5 ? `https://example.com/in/person-${id}` : ''},`);
}
write('new-signups-table.csv', `${rows.join('\n')}\n`);

// 5. Campaign stats. One went silent, one bounces, one is fine.
const stats = ['campaign,day,sent,bounced,replies,positive,unsubscribed'];
for (let d = 41; d >= 0; d--) {
  const day = iso(Date.parse('2026-01-30T00:00:00Z') - d * 24 * HOUR).slice(0, 10);
  const recent = d < 14;
  stats.push(`Q1 founders,${day},40,${d % 4 === 0 ? 1 : 0},${recent ? 0 : 2},${recent ? 0 : d % 2},0`);
  stats.push(`Agency owners,${day},30,${recent ? 3 : 0},1,${d % 3 === 0 ? 1 : 0},0`);
  stats.push(`Ops leaders,${day},30,0,${1 + (d % 2)},${d % 2},${d % 10 === 0 ? 1 : 0}`);
}
write('campaign-stats.csv', `${stats.join('\n')}\n`);
console.log(`Wrote the Acme example to ${out}`);
