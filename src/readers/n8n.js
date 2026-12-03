// Reads n8n workflow exports and execution lists. A workflow keeps its structure and nothing
// else: pinned rows and credentials never leave the file. A run keeps counts, never rows.

const READS = new Set(['get', 'getall', 'getmany', 'search', 'read', 'select', 'lookup', 'list', 'find', 'getrows', 'rowsget']);

const SEND = ['gmail', 'emailsend', 'sendgrid', 'mailgun', 'mailjet', 'microsoftoutlook', 'lemlist', 'brevo', 'sendinblue', 'twilio', 'whatsapp', 'linkedin', 'customerio', 'mautic', 'postmark', 'awsses'];
const CRM = ['hubspot', 'salesforce', 'pipedrive', 'zohocrm', 'copper', 'attio', 'freshworkscrm', 'highlevel', 'close'];
const STORE = ['googlesheets', 'airtable', 'postgres', 'mysql', 'supabase', 'notion', 'baserow', 'nocodb', 'mongodb', 'redis', 'microsoftexcel', 'snowflake', 'googlebigquery'];
const NOTIFY = ['slack', 'telegram', 'discord', 'mattermost', 'microsoftteams', 'pushover', 'googlechat'];
const ENRICH = { clearbit: 'company', hunter: 'email-find', dropcontact: 'email-find', phantombuster: 'scrape', uplead: 'email-find', brandfetch: 'company' };
const AI = ['openai', 'anthropic', 'mistralai', 'googlegemini', 'perplexity'];
const TRANSFORM = ['set', 'code', 'function', 'functionitem', 'merge', 'splitinbatches', 'itemlists', 'splitout', 'aggregate', 'sort', 'limit', 'datetime', 'editfields', 'html', 'markdown', 'crypto', 'renamekeys', 'summarize'];

// Where a plain HTTP request is going says what the step does.
const HOSTS = [
  ['send', null, ['api.instantly.ai', 'server.smartlead.ai', 'api.smartlead.ai', 'api.lemlist.com', 'api.heyreach.io', 'api.woodpecker.co', 'api.reply.io', 'api.mailshake.com', 'api.sendgrid.com', 'api.mailgun.net', 'api.resend.com', 'api.postmarkapp.com', 'api.brevo.com']],
  ['enrich', 'email-find', ['api.hunter.io', 'app.findymail.com', 'api.prospeo.io', 'api.dropcontact.com', 'api.dropcontact.io', 'app.icypeas.com', 'api.leadmagic.io', 'api.datagma.com', 'api.kaspr.io', 'api.lusha.com', 'api.rocketreach.co']],
  ['enrich', 'email-verify', ['api.zerobounce.net', 'api.neverbounce.com', 'api.millionverifier.com']],
  ['enrich', 'person', ['api.apollo.io', 'api.peopledatalabs.com', 'person.clearbit.com', 'company.clearbit.com', 'nubela.co', 'api.zoominfo.com', 'api.clay.com']],
  ['enrich', 'scrape', ['api.apify.com', 'api.phantombuster.com', 'api.firecrawl.dev']],
  ['enrich', 'search', ['api.exa.ai', 'api.tavily.com', 'serpapi.com']],
  ['crm', null, ['api.hubapi.com', 'api.pipedrive.com', 'api.attio.com', 'api.close.com']],
  ['store', null, ['api.airtable.com', 'sheets.googleapis.com', 'api.notion.com']],
  ['notify', null, ['hooks.slack.com', 'slack.com', 'api.telegram.org', 'discord.com']],
  ['ai', null, ['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com', 'api.mistral.ai', 'api.perplexity.ai', 'openrouter.ai']],
];

const GUARDS = /unsubscrib|opt[\s_-]?out|suppress|do[\s_-]?not[\s_-]?contact|\bdnc\b|block[\s_-]?list|blacklist|exclusion|exclude[sd]?[\s_-]?(list|domain|customer)|(is|existing|current)[\s_-]?customer|bounced/i;

const SECRET_NAME = /^(authorization|proxy-authorization|x-api-key|api[-_]?key|apikey|access[-_]?token|token|secret|password|x-auth-token)$/i;
const SECRET_VALUE = [
  /Bearer\s+[A-Za-z0-9._~+/-]{20,}=*/,
  /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{20,}/,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/,
  /[?&](?:api[-_]?key|apikey|access[-_]?token|token|key)=[A-Za-z0-9._-]{12,}/i,
];

const short = (type) => String(type || '').split('.').pop().toLowerCase();
const isExpression = (value) => typeof value === 'string' && (value.startsWith('=') || value.includes('{{'));

function hostOf(url) {
  if (typeof url !== 'string') return null;
  const plain = url.replace(/^=/, '').trim();
  if (plain.split('/').slice(0, 3).join('/').includes('{{')) return null;
  try { return new URL(plain).hostname.toLowerCase(); } catch { return null; }
}

function byHost(host) {
  for (const [kind, job, hosts] of HOSTS) {
    const hit = hosts.find((h) => host === h || host.endsWith(`.${h}`));
    if (hit) return { kind, job, tool: hit.replace(/^(api|app|server|hooks)\./, '') };
  }
  if (host.endsWith('.salesforce.com')) return { kind: 'crm', job: null, tool: 'salesforce.com' };
  if (host.endsWith('.supabase.co')) return { kind: 'store', job: null, tool: 'supabase.co' };
  return null;
}

function classify(node) {
  const name = short(node.type);
  const p = node.parameters || {};
  const op = String(p.operation || '').toLowerCase();
  const reads = READS.has(op);
  const base = (kind, extra = {}) => ({ kind, tool: name, job: null, ...extra });

  if (op === 'sendandwait') return base('approve');
  if (name.endsWith('trigger') || ['webhook', 'cron', 'interval', 'start'].includes(name)) {
    const how = /schedule|cron|interval/.test(name) ? 'schedule' : /^(webhook|formtrigger)$/.test(name) ? 'webhook' : name === 'manualtrigger' || name === 'start' ? 'manual' : name === 'errortrigger' ? 'error' : 'event';
    return base('trigger', { trigger: how, webhook_auth: how === 'webhook' ? String(p.authentication || 'none') : undefined });
  }
  if (name === 'if' || name === 'switch') return base('branch');
  if (name === 'filter') return base('filter');
  if (name === 'removeduplicates' || name === 'comparedatasets') return base('dedupe');
  if (name === 'wait') return base(['webhook', 'form'].includes(p.resume) ? 'approve' : 'wait');
  if (String(node.type).includes('langchain') || AI.includes(name)) return base('ai');
  if (SEND.includes(name)) return base(String(p.resource).toLowerCase() === 'draft' ? 'draft' : reads ? 'source' : 'send');
  if (CRM.includes(name)) return base(reads ? 'source' : 'crm_write');
  if (STORE.includes(name)) return base(reads || /^\s*=?\s*select\b/i.test(String(p.query || '')) ? 'source' : 'store_write');
  if (NOTIFY.includes(name)) return base('notify');
  if (ENRICH[name]) return base('enrich', { job: ENRICH[name] });
  if (TRANSFORM.includes(name)) return base('transform');
  if (name === 'httprequest') {
    const host = hostOf(p.url);
    const hit = host && byHost(host);
    const get = String(p.method || 'GET').toUpperCase() === 'GET';
    if (!hit) return { kind: 'http', tool: host || 'http', job: null };
    if (hit.kind === 'send') return { kind: get ? 'source' : 'send', tool: hit.tool, job: null };
    if (hit.kind === 'crm') return { kind: get ? 'source' : 'crm_write', tool: hit.tool, job: null };
    if (hit.kind === 'store') return { kind: get ? 'source' : 'store_write', tool: hit.tool, job: null };
    return { kind: hit.kind, tool: hit.tool, job: hit.job };
  }
  return base('other');
}

// A key typed straight into a step is found, and never repeated: only where it sits and how long it is.
function findSecrets(parameters) {
  const found = [];
  const seen = new Set();
  const add = (where, value) => {
    if (seen.has(where)) return;
    seen.add(where);
    found.push({ where, hint: `a literal value, ${String(value).length} characters` });
  };
  const visit = (value, trail) => {
    if (Array.isArray(value)) { value.forEach((v, i) => visit(v, `${trail}[${i}]`)); return; }
    if (value && typeof value === 'object') {
      if (typeof value.name === 'string' && SECRET_NAME.test(value.name) && typeof value.value === 'string' && value.value.length >= 12 && !isExpression(value.value)) {
        add(`${trail} "${value.name}"`, value.value);
      }
      for (const [key, v] of Object.entries(value)) visit(v, trail ? `${trail}.${key}` : key);
      return;
    }
    if (typeof value !== 'string') return;
    for (const pattern of SECRET_VALUE) {
      const hit = value.match(pattern);
      if (hit && !hit[0].includes('{{')) add(trail, hit[0]);
    }
  };
  visit(parameters, '');
  return found;
}

const isWorkflow = (x) => x && typeof x === 'object' && Array.isArray(x.nodes) && x.connections && typeof x.connections === 'object';
const isExecution = (x) => x && typeof x === 'object' && ('workflowId' in x || 'workflowData' in x) && ('startedAt' in x || 'stoppedAt' in x || 'finished' in x);
const listOf = (json) => (Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [json]);

export function detect(json) {
  const items = listOf(json);
  if (items.length && items.every(isWorkflow)) return 'n8n workflows';
  if (items.length && items.every(isExecution)) return 'n8n executions';
  return null;
}

function readWorkflow(raw, file) {
  const main = (outputs) => (Array.isArray(outputs?.main) ? outputs.main : []);
  // Model and memory nodes hang off an agent by non-main wires. They are part of that step.
  const wired = new Set();
  for (const [from, outputs] of Object.entries(raw.connections)) {
    for (const targets of main(outputs)) for (const t of targets || []) { wired.add(from); wired.add(t.node); }
  }
  const nodes = raw.nodes.filter((n) => short(n.type) !== 'stickynote' && (wired.has(n.name) || !Object.keys(raw.connections[n.name] || {}).some((k) => k !== 'main')));
  const steps = nodes.map((node) => {
    const { kind, tool, job, trigger, webhook_auth } = classify(node);
    const routed = node.onError === 'continueErrorOutput';
    const text = `${node.name} ${JSON.stringify(node.parameters || {})}`;
    return {
      name: node.name, kind, tool, job, ...(trigger ? { trigger } : {}), ...(webhook_auth ? { webhook_auth } : {}),
      disabled: node.disabled === true,
      on_error: routed ? 'error_output' : node.continueOnFail === true || node.onError === 'continueRegularOutput' ? 'continue' : 'stop',
      guards: ['filter', 'branch', 'source', 'transform', 'dedupe', 'http'].includes(kind) && GUARDS.test(text),
      secrets: findSecrets(node.parameters || {}),
    };
  });
  const names = new Set(steps.map((s) => s.name));
  const edges = [];
  for (const [from, outputs] of Object.entries(raw.connections)) {
    const outs = main(outputs);
    const routed = steps.find((s) => s.name === from)?.on_error === 'error_output';
    outs.forEach((targets, index) => {
      for (const t of targets || []) {
        if (names.has(from) && names.has(t.node)) edges.push({ from, to: t.node, ...(routed && index === outs.length - 1 ? { error: true } : {}) });
      }
    });
  }
  const id = String(raw.id ?? raw.name ?? 'workflow');
  return {
    key: `n8n:${id}`, id, name: raw.name || id, tool: 'n8n',
    active: typeof raw.active === 'boolean' ? raw.active : null,
    triggers: steps.filter((s) => s.kind === 'trigger' && !s.disabled).map((s) => s.trigger),
    steps, edges,
    error_workflow: Boolean(raw.settings?.errorWorkflow),
    file: file || null,
  };
}

function readExecution(raw) {
  const status = raw.status || (raw.finished === false ? 'error' : 'success');
  const run = {
    workflow: `n8n:${raw.workflowId ?? raw.workflowData?.id ?? raw.workflowData?.name}`,
    workflow_name: raw.workflowData?.name || null,
    id: String(raw.id ?? `${raw.workflowId}-${raw.startedAt}`),
    at: raw.startedAt || raw.stoppedAt || raw.createdAt,
    status: ['success', 'error', 'waiting', 'running'].includes(status) ? status : status === 'crashed' ? 'error' : 'other',
  };
  const runData = raw.data?.resultData?.runData;
  if (runData && typeof runData === 'object') {
    const count = (attempts) => {
      const last = Array.isArray(attempts) ? attempts[attempts.length - 1] : null;
      const outs = last?.data?.main;
      return Array.isArray(outs) ? outs.reduce((sum, items) => sum + (Array.isArray(items) ? items.length : 0), 0) : 0;
    };
    run.steps = Object.fromEntries(Object.entries(runData).map(([name, attempts]) => [name, count(attempts)]));
    const last = raw.data.resultData.lastNodeExecuted;
    if (last && last in run.steps) run.items_out = run.steps[last];
  }
  return run;
}

export function read(json, { file } = {}) {
  const kind = detect(json);
  const items = listOf(json);
  if (kind === 'n8n workflows') return { reader: kind, workflows: items.map((w) => readWorkflow(w, items.length === 1 ? file : null)) };
  return { reader: kind, runs: items.map(readExecution).filter((r) => r.at) };
}

// A fix is a few small edits to nodes, by name. The person imports the result themselves.
export function patch(json, workflowId, ops) {
  const copy = structuredClone(json);
  const target = listOf(copy).find((w) => String(w.id ?? w.name) === String(workflowId));
  if (!target) return null;
  const changes = [];
  for (const op of ops) {
    const node = target.nodes.find((n) => n.name === op.node);
    if (!node) continue;
    for (const [field, to] of Object.entries(op.set || {})) {
      changes.push({ node: op.node, field, from: node[field] ?? null, to });
      node[field] = to;
    }
    for (const field of op.remove || []) {
      if (field in node) { changes.push({ node: op.node, field, from: node[field], to: null }); delete node[field]; }
    }
  }
  return { json: copy, changes };
}
