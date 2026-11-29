import { listBets } from './bets.js';
import { scanContext } from './context.js';
import { rouletteStatus } from './ideas.js';
import { read } from './ledger.js';
import { idsOf } from './market.js';
import { runTests } from './brain-tests.js';
import { learn } from './log.js';
import { validatePlays } from './plays.js';
import { listRuns } from './run.js';
import { installedSkills } from './skills.js';
import { loadStack } from './stack.js';
import { contextVersion, git, loadConfig } from './workspace.js';

// One function answers "where do I stand?" for humans, agents and `gluely flow`.
export function diagnose(ws) {
  const cfg = loadConfig(ws);
  const context = scanContext(ws);
  const plays = validatePlays(ws);
  const tests = runTests(ws);
  const skills = installedSkills(ws);
  const stack = loadStack(ws);
  const version = contextVersion(ws);
  const learned = learn(ws);
  const waiting = listRuns(ws).filter((r) => r.status.startsWith('waiting'));
  const isRepo = git(ws, ['rev-parse', '--is-inside-work-tree']) === 'true';
  const bets = listBets(ws);
  const lab = {
    segments: idsOf(ws, 'segment').length,
    channels: idsOf(ws, 'channel').length,
    competitors: idsOf(ws, 'competitor').length,
    bets: bets.bets.length,
    running: bets.bets.filter((b) => b.status === 'running').length,
    won: bets.bets.filter((b) => b.status === 'won').length,
    lost: bets.bets.filter((b) => b.status === 'lost').length,
    talks: read(ws, 'talks').length,
    measurements: read(ws, 'measurements').length,
    revenue_rows: read(ws, 'revenue').length,
    unfinished_spins: rouletteStatus(ws).unfinished.length,
  };
  // A running bet the arithmetic has an answer for, or one past its deadline.
  const due = bets.bets.filter((b) => b.status === 'running' && (['kill', 'double_down', 'decide'].includes(b.recommend) || (b.days_left !== null && b.days_left < 0)));

  const { summary } = context;
  const isError = (i) => i.level === 'error';
  const errors = [...context.issues, ...plays.issues, ...bets.issues].filter(isError);
  const checks = [
    { name: 'git', ok: isRepo, detail: isRepo ? `context version ${version.version}` : 'not a git repo, so context changes have no versions' },
    { name: 'skills', ok: Object.values(skills).some((n) => n > 0), detail: Object.entries(skills).map(([h, n]) => `${h} ${n}`).join(', ') },
    { name: 'stack', ok: stack.named > 0, detail: `${stack.named}/${stack.layers.length} layers named` },
    { name: 'context', ok: summary.template === 0 && summary.total > 0, detail: `${summary.confirmed} confirmed, ${summary.draft} draft, ${summary.template} still templates` },
    { name: 'personas', ok: summary.personas > 0, detail: `${summary.personas} written` },
    { name: 'exclusions', ok: summary.excluded_companies > 0, detail: `${summary.excluded_companies} companies` },
    { name: 'map', ok: lab.segments > 0 && lab.channels > 0, detail: `${lab.segments} segments, ${lab.channels} channels, ${lab.competitors} competitors` },
    { name: 'bets', ok: lab.bets > 0 && !bets.issues.some(isError), detail: `${lab.bets} placed: ${lab.running} running, ${lab.won} won, ${lab.lost} lost` },
    { name: 'plays', ok: !plays.issues.some(isError), detail: `${plays.plays.length} found` },
    { name: 'logs', ok: lab.talks + lab.measurements > 0, detail: `${lab.talks} talks, ${lab.measurements} measurements, ${lab.revenue_rows} revenue rows` },
    { name: 'tests', ok: tests.passed, detail: `${tests.deterministic.passed}/${tests.deterministic.total} rule tests, ${tests.reasoned.correct}/${tests.reasoned.total} agent tests` },
  ];

  const inAgent = (text) => `Open your agent in this folder and type ${text}`;
  let next;
  if (summary.template > 0) next = { step: 'Fill your context', how: inAgent('/setup-gluely') };
  else if (waiting.some((r) => r.status !== 'waiting_agent')) {
    const r = waiting.find((x) => x.status !== 'waiting_agent');
    next = { step: `A person approves run ${r.id} of ${r.play}`, how: 'Read what it will spend or send, then type yes', command: `gluely runs approve ${r.id}` };
  } else if (waiting.length) next = { step: `Answer the rows run ${waiting[0].id} waits on`, how: 'Your agent reads each row and answers it', command: `gluely runs next ${waiting[0].id}` };
  else if (errors.length) next = { step: 'Fix the errors', how: 'See what these report, then fix each one', command: context.issues.some(isError) ? 'gluely context check' : plays.issues.some(isError) ? 'gluely plays validate' : 'gluely bets validate' };
  else if (!summary.excluded_companies) next = { step: 'Add your exclusions', how: 'List clients, investors and partners in context/exclusions/companies.csv' };
  else if (due.length) next = { step: `Decide on bet ${due[0].id}`, how: `The numbers say ${String(due[0].verdict).replace(/_/g, ' ')}. Read them, then close it with what you learned`, command: `gluely bets judge ${due[0].id}` };
  else if (tests.reasoned.pending.length) next = { step: 'Test the brain', how: inAgent('/gtm-mode, then ask it to run the brain tests') };
  else if (learned.open >= 3) next = { step: `Review ${learned.open} open lessons`, how: 'See what keeps coming up', command: 'gluely learn' };
  else if (!lab.segments) next = { step: 'Name who you sell to', how: 'One segment per kind of customer you could bet on. A draft is fine', command: 'gluely segments add <id> --name "<name>" --who "<one sentence>"' };
  else if (!lab.channels) next = { step: 'Name where you reach them', how: 'One channel per way you could reach a segment, even the ones done by hand', command: 'gluely channels add <id> --kind <kind> --stage <stage>' };
  else if (!lab.bets && !plays.plays.some((p) => p.status === 'active')) next = { step: 'Place your first bet', how: 'One segment, one channel, one number, your own baseline, a target and a deadline', command: 'gluely bets new <id> --segment <s> --channel <c> --metric <name> --baseline 3% --target 8% --deadline <YYYY-MM-DD>' };
  else if (lab.bets && !lab.running && bets.bets.some((b) => b.status === 'draft')) {
    const draft = bets.bets.find((b) => b.status === 'draft');
    next = { step: `Start bet ${draft.id}`, how: 'Fill any gaps in its file. Starting fixes the design, so the data cannot move the goalposts', command: `gluely bets start ${draft.id}` };
  } else if (lab.unfinished_spins) next = { step: 'Finish your roulette spin', how: 'A spin is finished when one of its ideas became a bet', command: 'gluely roulette' };
  else next = { step: 'Run your bets and log what happens', how: inAgent('/gtm-mode. Log every talk, measurement and decision the day it happens') };

  return {
    workspace: ws,
    company: cfg.company,
    context_version: version.version,
    ready: checks.every((c) => c.ok),
    checks,
    next,
    stack: Object.fromEntries(stack.layers.map((l) => [l.id, l.tool])),
    context: summary,
    plays: plays.plays.map(({ id, status, signal }) => ({ id, status, signal })),
    tests,
    runs_waiting: waiting.map((r) => ({ id: r.id, play: r.play, status: r.status })),
    learning: { open: learned.open, promoted: learned.promoted, decisions: learned.decisions },
    lab,
    bets_due: due.map((b) => ({ id: b.id, verdict: b.verdict, recommend: b.recommend })),
  };
}
