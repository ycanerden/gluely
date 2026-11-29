// The inventory of how GTM work actually gets done: by hand, by a script in this repo, by
// a play's workflow, or by a tool somewhere else. One YAML file each, so "what runs, who
// owns it, and which bet does it serve?" is answered from code. Manual ways are first-class:
// most things that work started as a person doing it ten times.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { today } from './ledger.js';
import { refuseNames } from './log.js';
import { fail } from './output.js';
import { loadPlays } from './plays.js';
import { AUTOMATION_KINDS, AUTOMATION_STATUSES } from './vocab.js';

const ID = /^[a-z0-9][a-z0-9-]*$/;
const dir = (ws) => path.join(ws, 'automations');

export function loadAutomations(ws) {
  if (!fs.existsSync(dir(ws))) return [];
  return fs.readdirSync(dir(ws)).filter((f) => /\.ya?ml$/.test(f) && !f.startsWith('_')).sort().map((file) => {
    try { return { file: `automations/${file}`, spec: YAML.parse(fs.readFileSync(path.join(dir(ws), file), 'utf8')) || {} }; }
    catch (error) { return { file: `automations/${file}`, spec: {}, parseError: error.message.split('\n')[0] }; }
  });
}

export function newAutomation(ws, id, { kind = 'manual', what, trigger, owner, where, steps, bet, play, channel } = {}) {
  if (!id || !ID.test(id)) fail('usage', 'Usage: gluely automations new <id> --kind <manual|script|workflow|external> --what "<one sentence>" [--trigger "..."] [--steps "a | b | c"] [--where <path or tool>] [--bet id]');
  if (!AUTOMATION_KINDS.includes(kind)) fail('bad_kind', `--kind must be one of ${AUTOMATION_KINDS.join(', ')}. manual is a runbook a person follows.`);
  const file = path.join(dir(ws), `${id}.yaml`);
  if (fs.existsSync(file)) fail('exists', `automations/${id}.yaml already exists.`);
  refuseNames([what, trigger, steps]);
  const spec = {
    id, status: 'draft', kind,
    what: what || '<one sentence: what it does and for whom>',
    trigger: trigger || '<when it runs: a schedule, an event, or "when someone remembers">',
    owner: owner || null,
    where: where || (kind === 'workflow' && play ? `plays/${play}.yaml` : null),
    serves: { bet: bet || null, play: play || null, channel: channel || null },
    steps: steps ? String(steps).split('|').map((s) => s.trim()).filter(Boolean) : [],
    last_checked: today(),
  };
  fs.mkdirSync(dir(ws), { recursive: true });
  fs.writeFileSync(file, YAML.stringify(spec, { lineWidth: 100 }));
  return { file: `automations/${id}.yaml`, automation: spec, issues: validateOne(ws, { file: `automations/${id}.yaml`, spec }) };
}

function validateOne(ws, { file, spec, parseError }, plays = loadPlays(ws)) {
  const issues = [];
  const add = (level, message) => issues.push({ level, file, message });
  if (parseError) { add('error', `not valid YAML: ${parseError}`); return issues; }
  if (!spec.id || path.basename(file).replace(/\.ya?ml$/, '') !== spec.id) add('error', 'id must match the file name');
  if (!AUTOMATION_STATUSES.includes(spec.status)) add('error', `status must be one of ${AUTOMATION_STATUSES.join(', ')}`);
  if (!AUTOMATION_KINDS.includes(spec.kind)) add('error', `kind must be one of ${AUTOMATION_KINDS.join(', ')}`);
  const live = spec.status === 'live';
  if (!spec.what || /^</.test(spec.what)) add(live ? 'error' : 'warn', 'say what it does in one sentence');
  if (live && !spec.owner) add('warn', 'no owner: when it breaks, who notices?');
  if (spec.kind === 'manual' && !(spec.steps || []).length) add(live ? 'error' : 'warn', 'a manual way needs its steps written down, or it lives in one head');
  if (spec.kind === 'script') {
    if (!spec.where) add('error', 'a script needs where: its path inside this repo');
    else if (!fs.existsSync(path.resolve(ws, spec.where)) || path.relative(ws, path.resolve(ws, spec.where)).startsWith('..')) add('error', `where points at ${spec.where}, which is not a file in this workspace`);
  }
  if (spec.kind === 'workflow') {
    const id = spec.serves?.play || String(spec.where || '').match(/plays\/([a-z0-9-]+)\.ya?ml/)?.[1];
    const play = plays.find((p) => p.spec.id === id);
    if (!play) add('error', 'a workflow automation needs serves.play: a play in plays/');
    else if (!play.spec.workflow) add('warn', `play ${id} has no workflow yet`);
  }
  if (spec.kind === 'external' && !spec.where) add('warn', 'say where it lives: the tool and the name of the workflow there');
  return issues;
}

export function listAutomations(ws) {
  const plays = loadPlays(ws);
  const automations = loadAutomations(ws).map((a) => ({
    id: a.spec.id || a.file, file: a.file, status: a.spec.status, kind: a.spec.kind, what: a.spec.what, trigger: a.spec.trigger,
    owner: a.spec.owner || null, where: a.spec.where || null, serves: a.spec.serves || {}, steps: (a.spec.steps || []).length,
    last_checked: a.spec.last_checked || null, issues: validateOne(ws, a, plays),
  }));
  return { automations, issues: automations.flatMap((a) => a.issues) };
}
