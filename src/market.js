// The map every bet is placed on: who you sell to (segments), who is in the deal
// (personas with a role), where you reach them (channels) and who else they could pick
// (competitors). Each is one markdown file in context/, so a person approves what the
// brain believes and git remembers every change.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { append, asList, read, readDay, today } from './ledger.js';
import { refuseNames } from './log.js';
import { fail } from './output.js';
import { CHANNEL_KINDS, COMPETITOR_CHECKS, COMPETITOR_TYPES, PERSONA_ROLES, STAGES } from './vocab.js';
import { loadConfig, normalizeDomain, readFrontmatter } from './workspace.js';

const ID = /^[a-z0-9][a-z0-9-]*$/;
const DAY = 86400000;

export const KINDS = {
  segment: { dir: 'context/segments', label: 'segment' },
  channel: { dir: 'context/channels', label: 'channel' },
  competitor: { dir: 'context/competitors', label: 'competitor' },
  persona: { dir: 'context/personas', label: 'persona' },
};

export function loadKind(ws, kind) {
  const dir = path.join(ws, KINDS[kind].dir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !f.startsWith('_')).sort().map((f) => {
    const { data, body } = readFrontmatter(path.join(dir, f));
    const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
    return { ...(data || {}), id: data?.id || f.replace(/\.md$/, ''), name: data?.name || title || data?.id, file: `${KINDS[kind].dir}/${f}`, body };
  });
}

export const idsOf = (ws, kind) => loadKind(ws, kind).map((e) => e.id);

// "A spreadsheet", "Spreadsheets" and "spreadsheet" all mean the competitor with that id or name.
const plain = (text) => String(text).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(?:a|an|the)\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/s$/, '');
export function resolveCompetitor(ws, name) {
  const want = plain(name);
  const found = loadKind(ws, 'competitor').find((c) => [c.id, c.name, String(c.id).replace(/-/g, ' ')].some((v) => v && plain(v) === want));
  return found ? found.id : null;
}

function writeEntity(ws, kind, id, front, body) {
  if (!id || !ID.test(id)) fail('usage', `A ${KINDS[kind].label} id uses lowercase letters, numbers and dashes, for example ${kind === 'channel' ? 'linkedin-dm' : kind === 'segment' ? 'seed-stage-saas' : kind === 'persona' ? 'head-of-ops' : 'rival-co'}.`);
  const rel = `${KINDS[kind].dir}/${id}.md`;
  const full = path.join(ws, rel);
  if (fs.existsSync(full)) fail('exists', `${rel} already exists.`, 'Edit the file, or pick another id.');
  refuseNames([body, ...Object.values(front).filter((v) => typeof v === 'string')]);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, `---\n${YAML.stringify(front)}---\n${body}`);
  return { ...front, file: rel };
}

const line = (label, value, hint) => `**${label}:** ${value || `<${hint}>`}`;

export function addSegment(ws, id, { name, who, why, size, buyer, user, influencer, recognise, evidence }) {
  const front = {
    id, status: 'draft', name: name || id,
    ...(size !== undefined ? { size: Number(String(size).replace(/[, ]/g, '')) || String(size) } : {}),
    buyer: buyer || null,
    users: asList(user),
    influencers: asList(influencer),
    evidence: evidence || 'hunch',
    updated: today(),
  };
  const body = `# ${front.name}\n\n${[
    line('Who they are', who, 'one sentence a stranger could use to find them'),
    line('Why they need it now', why, 'the pain, in their words'),
    line('How to recognise one', recognise, 'what you can check from a title and a company record'),
  ].join('\n')}\n`;
  const known = new Set(idsOf(ws, 'persona'));
  const strangers = [...new Set([front.buyer, ...front.users, ...front.influencers].filter((p) => p && !known.has(p)))];
  return { ...writeEntity(ws, 'segment', id, front, body), warnings: strangers.map((p) => `It names persona "${p}", which has no file yet. Add it: gluely personas add ${p} --name "<name>" --role <${PERSONA_ROLES.join('|')}>`) };
}

export function addPersona(ws, id, { name, role, title, 'not-title': notTitle, owns, pains, triggers, needs } = {}) {
  if (role !== undefined && !PERSONA_ROLES.includes(role)) fail('bad_role', `--role must be one of ${PERSONA_ROLES.join(', ')}.`);
  const front = { id, status: 'draft', ...(role ? { role } : {}), titles_include: asList(title), titles_exclude: asList(notTitle), updated: today() };
  const body = `# ${name || id}\n\n${[
    line('Owns', owns, "what they're measured on"),
    line('Pains, in their words', pains, 'short paraphrase'),
    line('Triggers', triggers, 'what makes them act now'),
    line('What they need from us', needs, 'the smallest useful next step'),
  ].join('\n')}\n`;
  return writeEntity(ws, 'persona', id, front, body);
}

export function addChannel(ws, id, { name, kind = 'other', stage = 'pipeline', owner, cost, how }) {
  if (!CHANNEL_KINDS.includes(kind)) fail('bad_kind', `--kind must be one of ${CHANNEL_KINDS.join(', ')}.`);
  if (!STAGES.includes(stage)) fail('bad_stage', `--stage must be one of ${STAGES.join(', ')}: where in the revenue engine this channel works.`);
  const front = { id, status: 'draft', name: name || id, kind, stage, owner: owner || null, updated: today() };
  const body = `# ${front.name}\n\n${[
    line('How we use it', how, 'what a person or an automation actually does here'),
    line('What it costs', cost, 'money and hours per week'),
  ].join('\n')}\n`;
  return writeEntity(ws, 'channel', id, front, body);
}

export function addCompetitor(ws, id, { name, domain, type = 'direct', segments, sells, wins, loses, pricing }) {
  if (!COMPETITOR_TYPES.includes(type)) fail('bad_type', `--type must be one of ${COMPETITOR_TYPES.join(', ')}. status_quo is "they keep doing what they do today".`);
  const front = { id, status: 'draft', name: name || id, domain: normalizeDomain(domain) || null, type, segments: asList(segments), updated: today() };
  const body = `# ${front.name}\n\n${[
    line('What they sell', sells, 'one sentence'),
    line('Where we win', wins, 'what a buyer said, not what we hope'),
    line('Where we lose', loses, 'the honest version'),
    line('Pricing', pricing, 'what you saw, with the date'),
  ].join('\n')}\n`;
  return writeEntity(ws, 'competitor', id, front, body);
}

export function setPersonaRole(ws, id, role) {
  if (!PERSONA_ROLES.includes(role)) fail('bad_role', `A role is one of ${PERSONA_ROLES.join(', ')}.`);
  const persona = loadKind(ws, 'persona').find((p) => p.id === id);
  if (!persona) fail('unknown_persona', `No persona "${id}" in context/personas/.`);
  const full = path.join(ws, persona.file);
  const text = fs.readFileSync(full, 'utf8');
  const next = /^role:.*$/m.test(text) ? text.replace(/^role:.*$/m, `role: ${role}`) : text.replace(/^---\r?\n/, `---\nrole: ${role}\n`);
  fs.writeFileSync(full, next);
  return { id, role, file: persona.file };
}

// Who buys, who uses, who influences: one answer for the whole brain.
export function whoIsWho(ws) {
  const personas = loadKind(ws, 'persona').map(({ id, name, role, file }) => ({ id, name, role: PERSONA_ROLES.includes(role) ? role : null, file }));
  const segments = loadKind(ws, 'segment').map(({ id, name, status, size, buyer, users, influencers, evidence, file }) => ({
    id, name, status, size: size ?? null, buyer: buyer || null, users: users || [], influencers: influencers || [], evidence: evidence || 'hunch', file,
  }));
  const known = new Set(personas.map((p) => p.id));
  const issues = [];
  for (const s of segments) {
    for (const p of [s.buyer, ...s.users, ...s.influencers].filter(Boolean)) {
      if (!known.has(p)) issues.push({ level: 'warn', file: s.file, message: `names persona "${p}", which has no file in context/personas/` });
    }
    if (!s.buyer) issues.push({ level: 'warn', file: s.file, message: 'no buyer named: who signs?' });
  }
  for (const p of personas) if (!p.role) issues.push({ level: 'warn', file: p.file, message: `no role yet. Add role: ${PERSONA_ROLES.join(' | ')} to its frontmatter` });
  return {
    segments,
    personas,
    by_role: Object.fromEntries(PERSONA_ROLES.map((r) => [r, personas.filter((p) => p.role === r).map((p) => p.id)])),
    issues,
  };
}

export function listChannels(ws) {
  return loadKind(ws, 'channel').map(({ id, name, status, kind, stage, owner, file }) => ({ id, name, status, kind: kind || 'other', stage: stage || null, owner: owner || null, file }));
}

// ---------- competitors: a file for what we believe, a ledger for what we saw ----------

export function sawCompetitor(ws, id, { what, text, source, on, by }) {
  const known = idsOf(ws, 'competitor');
  if (!known.includes(id)) fail('unknown_competitor', `No competitor "${id}" in context/competitors/.`, `Add it first: gluely competitors add ${id} --name "<name>" --type direct`);
  if (!COMPETITOR_CHECKS.includes(what)) fail('bad_what', `--what must be one of ${COMPETITOR_CHECKS.join(', ')}.`);
  if (!text) fail('usage', 'Usage: gluely competitors saw <id> --what <check> --text "<what you saw>" [--source <url>]');
  return append(ws, 'sightings', { on: readDay(on), competitor: id, what, text, ...(source ? { source } : {}) }, { by, check: [text] });
}

export function competitorReport(ws, { now = Date.now() } = {}) {
  const maxAge = Number(loadConfig(ws).refresh_days?.competitor) || 30;
  const sightings = read(ws, 'sightings');
  const files = loadKind(ws, 'competitor');
  // A talk logged before a competitor had a file may spell it differently. Read both as the same one.
  const same = (name) => files.find((c) => [c.id, c.name, String(c.id).replace(/-/g, ' ')].some((v) => v && plain(v) === plain(String(name).replace(/-/g, ' '))))?.id || name;
  const talks = read(ws, 'talks').map((t) => ({ ...t, competitors: (t.competitors || []).map(same) }));
  const revenue = read(ws, 'revenue');
  const competitors = files.map((c) => {
    const mine = sightings.filter((s) => s.competitor === c.id).sort((a, b) => String(a.on).localeCompare(String(b.on)));
    // Doing nothing has no pricing page. What buyers say about it lives in the talks.
    const checks = (c.type === 'status_quo' ? [] : COMPETITOR_CHECKS).map((what) => {
      const last = mine.filter((s) => s.what === what).map((s) => s.on).sort().at(-1) || null;
      const days = last ? Math.floor((now - Date.parse(`${last}T00:00:00Z`)) / DAY) : null;
      return { what, last, days, stale: days === null || days > maxAge };
    });
    const deals = revenue.filter((r) => r.competitor === c.id);
    return {
      id: c.id, name: c.name, type: c.type || 'direct', domain: c.domain || null, status: c.status, segments: c.segments || [], file: c.file,
      sightings: mine.length,
      last_seen: mine.map((s) => s.on).sort().at(-1) || null,
      checks,
      to_check: checks.filter((k) => k.stale).map((k) => k.what),
      mentioned_in_talks: talks.filter((t) => (t.competitors || []).includes(c.id)).length,
      named_in_lost_talks: talks.filter((t) => ['lost', 'churned'].includes(t.with) && (t.competitors || []).includes(c.id)).length,
      won_against: deals.filter((r) => r.type === 'won').reduce((a, r) => a + (r.customers || 1), 0),
      lost_to: deals.filter((r) => r.type === 'lost' || r.type === 'churn').reduce((a, r) => a + (r.customers || 1), 0),
      latest: mine.slice(-3).reverse().map(({ on, what, text, source }) => ({ on, what, text, source: source || null })),
    };
  });
  const known = new Set(competitors.map((c) => c.id));
  // Names buyers keep saying that nobody has written a file for yet.
  const unknown = {};
  for (const t of talks) for (const name of t.competitors || []) if (!known.has(name)) unknown[name] = (unknown[name] || 0) + 1;
  return {
    competitors,
    refresh_days: maxAge,
    unnamed: Object.entries(unknown).sort((a, b) => b[1] - a[1]).map(([name, times]) => ({ name, times })),
    note: 'Gluely never visits a site. Your agent looks, with its own tools, and logs each thing it sees with gluely competitors saw.',
  };
}
