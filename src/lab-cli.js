// The lab's commands: bets, the market map, the ledgers, the roulette, the playbook and
// search. Same contract as cli.js: each returns { data, render, exit }, and --json skips render.
import fs from 'node:fs';
import path from 'node:path';
import { listAutomations, newAutomation } from './automations.js';
import { closeBet, judgeBet, listBets, measureBet, newBet, pauseBet, planBet, reopenBet, setBet, startBet } from './bets.js';
import { seedDemo } from './demo.js';
import { addIdea, dropIdea, listIdeas, promoteIdea, rouletteStatus, spin } from './ideas.js';
import { exportAll, retract } from './ledger.js';
import { addChannel, addCompetitor, addSegment, competitorReport, listChannels, sawCompetitor, setPersonaRole, whoIsWho } from './market.js';
import { color, fail, mark, printIssues } from './output.js';
import { writePlaybook } from './playbook.js';
import { addRevenue, revenueReport } from './revenue.js';
import { importRows } from './import.js';
import { buildAgenda, buildScoreboard, renderScoreboard } from './scoreboard.js';
import { buildMap, search } from './search.js';
import { addTalk, listTalks, talkThemes } from './talks.js';
import { requireWorkspace } from './workspace.js';

const line = (ok, text) => console.log(`${ok ? mark.ok() : mark.bad()} ${text}`);
const warn = (list) => { for (const w of list || []) console.log(`${mark.warn()} ${w}`); };
const pct = (v) => (v === null || v === undefined ? '-' : `${(v * 100).toFixed(v < 0.1 && v > 0 ? 1 : 0)}%`);
const shown = (j) => (j.rate === null ? 'no data' : j.metric.type === 'count' ? `${Number(j.rate.toFixed(2))} per ${j.metric.per || 'period'}` : pct(j.rate));
const base = (j) => (j.baseline.value === null ? 'none' : j.metric.type === 'count' ? Number(j.baseline.value.toFixed(2)) : pct(j.baseline.value));

// A flag nobody reads is a mistake waiting to be believed, so unknown ones are refused.
const BET_FLAGS = ['hypothesis', 'segment', 'persona', 'channel', 'stage', 'metric', 'type', 'hit', 'per', 'direction', 'baseline', 'baseline-hits', 'baseline-n', 'baseline-source', 'target', 'min-sample', 'deadline', 'budget', 'how', 'owner', 'wild'];
export const FLAGS = {
  'bets plan': ['type', 'baseline', 'target', 'pace', 'direction'],
  'bets new': [...BET_FLAGS, 'play', 'automation', 'from-play', 'idea'],
  'bets set': BET_FLAGS,
  'bets start': ['started'],
  'bets measure': ['n', 'hits', 'spent', 'value', 'on', 'arm', 'note'],
  'bets close': ['verdict', 'why', 'next', 'surprise', 'claims'],
  'bets reopen': ['why'],
  'segments add': ['name', 'who', 'why', 'recognise', 'size', 'buyer', 'user', 'influencer', 'evidence'],
  'channels add': ['name', 'kind', 'stage', 'owner', 'cost', 'how'],
  'competitors add': ['name', 'domain', 'type', 'segments', 'sells', 'wins', 'loses', 'pricing'],
  'competitors saw': ['what', 'text', 'source', 'on'],
  'talk add': ['with', 'summary', 'account', 'role', 'persona', 'segment', 'channel', 'bet', 'play', 'source', 'on', 'pain', 'objection', 'request', 'praise', 'quote', 'competitor', 'decision', 'next'],
  'revenue add': ['type', 'account', 'amount', 'period', 'customers', 'segment', 'channel', 'bet', 'play', 'persona', 'competitor', 'why', 'on'],
  'ideas add': ['text', 'spin', 'slot', 'segment', 'channel', 'impact', 'confidence', 'effort'],
  'ideas promote': ['as', ...BET_FLAGS],
  'automations new': ['kind', 'what', 'trigger', 'owner', 'where', 'steps', 'bet', 'play', 'channel'],
};
function allow(flags, command) {
  const known = FLAGS[command];
  const unknown = Object.keys(flags).filter((k) => !known.includes(k) && !['json', 'by'].includes(k));
  if (unknown.length) fail('unknown_flag', `gluely ${command} has no --${unknown[0]}.`, `It takes: ${known.map((k) => `--${k}`).join(' ')}`);
}

function renderJudged(j) {
  console.log(color.bold(`Bet: ${j.bet}`) + color.dim(`   ${j.status}${j.wild ? ', wild' : ''}   ${j.channel || '?'} x ${j.segment || '?'}`));
  console.log(color.dim(`  ${j.hypothesis}`));
  if (j.measured.n) {
    const range = j.could_be ? color.dim(` (could really be ${j.metric.type === 'count' ? `${Number(j.could_be[0].toFixed(2))} to ${Number(j.could_be[1].toFixed(2))}` : `${pct(j.could_be[0])} to ${pct(j.could_be[1])}`})`) : '';
    console.log(`  ${j.metric.name}: ${shown(j)} from ${j.measured.n}${range}`);
    console.log(`  baseline ${base(j)}${j.baseline.measured ? '' : color.dim(' (not measured)')}, target ${j.target === null ? 'none' : j.metric.type === 'count' ? j.target : pct(j.target)}`);
    const chance = (v) => (v > 0.995 ? 'over 99%' : v < 0.005 ? 'under 1%' : pct(v));
    if (j.p_beats_baseline !== null) console.log(`  ${chance(j.p_beats_baseline)} chance it beats the baseline${j.p_hits_target === null ? '' : `, ${chance(j.p_hits_target)} chance it reaches the target`}`);
    else if (j.p_hits_target !== null) console.log(`  ${chance(j.p_hits_target)} chance it reaches the target`);
    if (j.cost.per_hit !== null) console.log(`  ${j.cost.per_hit.toFixed(2)} spent per ${j.metric.hit || 'hit'}`);
  }
  line(['winning', 'keep_going', 'too_early', 'no_data'].includes(j.verdict), `${j.verdict.replace(/_/g, ' ')}: ${j.why}`);
  warn(j.warnings);
  if (['kill', 'double_down', 'decide'].includes(j.recommend) && !j.closed) console.log(color.dim(`  A suggestion. A person closes it: gluely bets close ${j.bet} --verdict <won|lost|inconclusive> --why "<what you learned>"`));
}

export const labCommands = {
  bets(args) {
    const ws = requireWorkspace();
    const [sub = 'list', id] = args._;
    const f = args.flags;
    if (sub === 'plan') {
      allow(f, 'bets plan');
      const data = planBet({ type: f.type, baseline: f.baseline, target: f.target, pace: f.pace, direction: f.direction });
      return { data, render() { line(true, data.says); warn(data.warnings); } };
    }
    if (sub === 'new') {
      allow(f, 'bets new');
      const data = newBet(ws, id, f);
      return { data, render() { line(true, `Placed ${data.file}`); printIssues(data.issues); console.log(`${mark.next()} ${data.next}`); } };
    }
    if (sub === 'set') {
      allow(f, 'bets set');
      const data = setBet(ws, id, f);
      return { data, render() { line(true, `${data.bet}: changed ${data.changed.join(', ')}`); printIssues(data.issues); if (data.ready) console.log(`${mark.next()} ${data.next}`); } };
    }
    if (sub === 'start') {
      allow(f, 'bets start');
      const data = startBet(ws, id, { by: f.by, started: f.started });
      return { data, render() { line(true, `${data.bet} is running. Its design is now fixed.`); printIssues(data.issues); console.log(`${mark.next()} ${data.next}`); } };
    }
    if (sub === 'measure') {
      allow(f, 'bets measure');
      const data = measureBet(ws, id, f);
      return { data, render() { line(true, `Added ${data.added.hits} of ${data.added.n} to ${id} on ${data.added.on}`); renderJudged(data); } };
    }
    if (sub === 'judge' || sub === 'show') {
      const data = judgeBet(ws, id);
      return { data, render: () => renderJudged(data) };
    }
    if (sub === 'close') {
      allow(f, 'bets close');
      const data = closeBet(ws, id, { verdict: f.verdict, why: f.why, next: f.next, surprise: f.surprise, claims: f.claims, by: f.by });
      return { data, render() { line(true, `${data.bet} closed as ${data.status}`); warn(data.warnings); console.log(`${mark.next()} ${data.next}`); } };
    }
    if (sub === 'reopen') {
      allow(f, 'bets reopen');
      const data = reopenBet(ws, id, { why: f.why, by: f.by });
      return { data, render: () => line(true, `${data.bet} is running again. Its earlier verdict is kept in the file.`) };
    }
    if (sub === 'pause' || sub === 'resume') {
      const data = pauseBet(ws, id, { why: f.why, by: f.by });
      return { data, render: () => line(true, `${data.bet} is ${data.status}`) };
    }
    if (!['list', 'validate'].includes(sub)) fail('usage', 'Usage: gluely bets [list | validate | plan | new <id> | set <id> | start <id> [--started <day>] | measure <id> | judge <id> | close <id> | reopen <id> | pause <id>]');
    const data = listBets(ws, { status: f.status, segment: f.segment, channel: f.channel });
    const failed = data.issues.some((i) => i.level === 'error');
    return {
      data: { ok: !failed, ...data },
      exit: sub === 'validate' && failed ? 1 : 0,
      render() {
        if (!data.bets.length) console.log(color.dim('No bets yet. Place one: gluely bets new <id> --segment <s> --channel <c> --metric <name> --baseline 3% --target 8%'));
        for (const b of data.bets) console.log(`${String(b.id).padEnd(26)} ${String(b.status).padEnd(13)} ${String(b.verdict || '').replace(/_/g, ' ').padEnd(15)} ${color.dim(`${b.channel || '?'} x ${b.segment || '?'}  n=${b.n ?? 0}`)}`);
        if (sub === 'validate') { line(!failed, failed ? 'Bets need fixing' : 'Bets are valid'); printIssues(data.issues); }
      },
    };
  },

  next() {
    const data = buildAgenda(requireWorkspace());
    return {
      data,
      render() {
        console.log(color.bold('This week') + color.dim(`   ${data.items.length} things, most urgent first`));
        if (!data.items.length) console.log(color.dim('  Nothing is waiting. Place a bet or log a talk.'));
        for (const item of data.items) { console.log(`  ${item.urgency <= 1 ? mark.bad() : item.urgency <= 2 ? mark.warn() : mark.next()} ${item.what}`); console.log(color.dim(`      $ ${item.command}`)); }
      },
    };
  },

  import(args) {
    const data = importRows(requireWorkspace(), args._[0], args._[1], { bet: args.flags.bet, by: args.flags.by });
    return { data, render() { line(true, `${data.imported} rows from ${data.file} added to ${data.ledger}`); warn(data.warnings.slice(0, 8)); } };
  },

  scoreboard() {
    const data = buildScoreboard(requireWorkspace());
    return { data, render: () => renderScoreboard(data, { color, line }) };
  },

  segments(args) {
    const ws = requireWorkspace();
    if (args._[0] === 'add') {
      allow(args.flags, 'segments add');
      const data = addSegment(ws, args._[1], args.flags);
      return { data, render: () => line(true, `Segment written to ${data.file} as a draft. Fill it in, then a person confirms it.`) };
    }
    if (args._[0]) fail('usage', 'Usage: gluely segments | gluely segments add <id> --name "<name>" --who "<one sentence>" [--buyer <persona>] [--user <persona>] [--influencer <persona>] [--size n]');
    const data = whoIsWho(ws);
    return {
      data,
      render() {
        if (!data.segments.length) console.log(color.dim('No segments yet. gluely segments add <id> --name "<name>" --who "<who they are>"'));
        for (const s of data.segments) console.log(`${s.id.padEnd(24)} ${color.dim(`${s.evidence}  buyer ${s.buyer || '?'}  users ${s.users.join(',') || '?'}  influencers ${s.influencers.join(',') || '?'}`)}`);
        printIssues(data.issues);
      },
    };
  },

  personas(args) {
    const ws = requireWorkspace();
    if (args._[0] === 'role') {
      const data = setPersonaRole(ws, args._[1], args._[2]);
      return { data, render: () => line(true, `${data.id} is a ${data.role}`) };
    }
    if (args._[0]) fail('usage', 'Usage: gluely personas | gluely personas role <id> <buyer|user|champion|influencer|blocker>');
    const data = whoIsWho(ws);
    return { data: { personas: data.personas, by_role: data.by_role }, render() { for (const p of data.personas) console.log(`${p.id.padEnd(24)} ${color.dim(p.role || 'no role yet')}`); } };
  },

  channels(args) {
    const ws = requireWorkspace();
    if (args._[0] === 'add') {
      allow(args.flags, 'channels add');
      const data = addChannel(ws, args._[1], args.flags);
      return { data, render: () => line(true, `Channel written to ${data.file} as a draft.`) };
    }
    if (args._[0]) fail('usage', 'Usage: gluely channels | gluely channels add <id> --name "<name>" --kind <kind> --stage <stage>');
    const board = buildScoreboard(ws);
    const data = {
      channels: listChannels(ws).map((c) => {
        const bets = board.bets.filter((b) => b.channel === c.id);
        return { ...c, bets: bets.length, working: bets.filter((b) => ['working', 'promising'].includes(b.state)).map((b) => b.id), not_working: bets.filter((b) => b.state === 'not_working').map((b) => b.id), running: bets.filter((b) => b.state === 'testing').map((b) => b.id), revenue: board.revenue.by_channel.find((r) => r.id === c.id) || null };
      }),
    };
    return {
      data,
      render() {
        if (!data.channels.length) console.log(color.dim('No channels yet. gluely channels add <id> --kind outbound --stage pipeline'));
        for (const c of data.channels) console.log(`${c.id.padEnd(22)} ${c.kind.padEnd(10)} ${color.dim(`${c.bets} bets: ${c.working.length} working, ${c.running.length} running, ${c.not_working.length} dead`)}`);
      },
    };
  },

  competitors(args) {
    const ws = requireWorkspace();
    const [sub, id] = args._;
    if (sub === 'add') {
      allow(args.flags, 'competitors add');
      const data = addCompetitor(ws, id, args.flags);
      return { data, render: () => line(true, `Competitor written to ${data.file} as a draft.`) };
    }
    if (sub === 'saw') {
      allow(args.flags, 'competitors saw');
      const data = sawCompetitor(ws, id, args.flags);
      return { data, render: () => line(true, `Kept as ${data.id}: ${data.competitor} ${data.what}`) };
    }
    const report = competitorReport(ws);
    if (sub === 'check') {
      const one = report.competitors.find((c) => c.id === id);
      if (!one) fail('unknown_competitor', `No competitor "${id}".`, 'Run gluely competitors to see them.');
      const data = { ...one, refresh_days: report.refresh_days, how: `Look at each stale check with your own tools, then log what you see: gluely competitors saw ${id} --what <check> --text "<what you saw>" --source <url>`, note: report.note };
      return {
        data,
        render() {
          console.log(color.bold(`${data.name}`) + color.dim(`   ${data.type}, ${data.sightings} sightings`));
          if (!data.checks.length) console.log(color.dim('  Doing nothing has no site to visit. What buyers say about it is in gluely talk themes.'));
          for (const k of data.checks) console.log(`  ${k.stale ? mark.warn() : mark.ok()} ${k.what.padEnd(12)} ${color.dim(k.last ? `${k.last}, ${k.days} days ago` : 'never checked')}`);
          console.log(`${mark.next()} ${data.how}`);
        },
      };
    }
    if (sub) fail('usage', 'Usage: gluely competitors | add <id> --name "<name>" --type direct | saw <id> --what <check> --text "..." | check <id>');
    return {
      data: report,
      render() {
        if (!report.competitors.length) console.log(color.dim('No competitors yet. gluely competitors add <id> --name "<name>" --type direct'));
        for (const c of report.competitors) console.log(`${c.id.padEnd(22)} ${c.type.padEnd(11)} ${color.dim(`${c.sightings} sightings, in ${c.mentioned_in_talks} talks, won ${c.won_against} lost ${c.lost_to}, ${c.to_check.length} checks stale`)}`);
        for (const u of report.unnamed) console.log(`${mark.warn()} buyers named "${u.name}" ${u.times}x, and it has no file yet`);
      },
    };
  },

  talk(args) {
    const ws = requireWorkspace();
    const sub = args._[0] || 'list';
    if (sub === 'add') {
      allow(args.flags, 'talk add');
      const data = addTalk(ws, args.flags);
      return { data, render() { line(true, `Kept as ${data.added.id}`); warn(data.warnings); } };
    }
    if (sub === 'themes') {
      const data = talkThemes(ws, args.flags);
      return {
        data,
        render() {
          console.log(color.bold(`What ${data.talks} talks keep saying`));
          for (const [kind, list] of Object.entries(data.themes)) {
            if (!list.length) continue;
            console.log(`\n${color.bold(kind)}`);
            for (const x of list.slice(0, 8)) console.log(`  ${String(x.independent_sources).padStart(2)}x  ${x.text} ${color.dim(x.evidence)}`);
          }
          if (data.competitors.length) console.log(`\n${color.bold('competitors named')}  ${data.competitors.map((c) => `${c.id} ${c.times}x`).join(', ')}`);
        },
      };
    }
    if (sub !== 'list') fail('usage', 'Usage: gluely talk [list | add --with <who> --summary "..." | themes]');
    const data = listTalks(ws, args.flags);
    return {
      data,
      render() {
        if (!data.total) console.log(color.dim('No talks yet. After any conversation: gluely talk add --with customer --summary "..."'));
        for (const t of data.talks) console.log(`${color.dim(t.on)} ${t.id}  ${t.with.padEnd(9)} ${t.summary.slice(0, 90)}`);
      },
    };
  },

  revenue(args) {
    const ws = requireWorkspace();
    if (args._[0] === 'add') {
      allow(args.flags, 'revenue add');
      const data = addRevenue(ws, args.flags);
      return { data, render() { line(true, `Kept as ${data.added.id}: ${data.added.type} ${data.added.account} ${data.added.amount}`); warn(data.warnings); } };
    }
    if (args._[0]) fail('usage', 'Usage: gluely revenue | gluely revenue add --type <pipeline|won|lost|expansion|contraction|churn> --account <alias> --amount <n>');
    const data = revenueReport(ws, { since: args.flags.since });
    return {
      data,
      render() {
        const t = data.totals;
        console.log(color.bold('Revenue') + color.dim(`   ${t.won} won, ${t.lost} lost, ${pct(t.win_rate)} win rate`));
        console.log(`  won ${t.won_value} a year, open pipeline ${t.open_pipeline}, churned ${t.churned_value}`);
        for (const c of data.by_channel) console.log(`  ${c.id.padEnd(22)} ${color.dim(`${c.won} won, ${c.lost} lost, ${c.won_value} a year`)}`);
        console.log(color.dim(`  ${data.note}`));
      },
    };
  },

  roulette(args) {
    const ws = requireWorkspace();
    if (args._[0] === 'spin') {
      const data = spin(ws, { n: args.flags.n, seed: args.flags.seed, by: args.flags.by });
      return {
        data,
        render() {
          console.log(color.bold(`Spin ${data.spin}`) + color.dim('   ten constraints. Answer each with one idea, then try at least one.'));
          for (const s of data.slots) console.log(`  ${String(s.slot).padStart(2)}. ${s.prompt}`);
          for (const r of data.rules) console.log(`${mark.next()} ${r}`);
          if (data.warning) console.log(`${mark.warn()} ${data.warning}`);
        },
      };
    }
    if (args._[0]) fail('usage', 'Usage: gluely roulette | gluely roulette spin [--n 10] [--seed <any text>]');
    const data = rouletteStatus(ws);
    return {
      data,
      render() {
        console.log(color.bold('Roulette') + color.dim(`   ${data.ideas} ideas, ${data.tried} tried, ${data.open} open`));
        for (const s of data.spins) line(s.finished, `${s.spin}  ${s.ideas}/${s.slots} ideas, ${s.tried} tried`);
        if (!data.spins.length) console.log(`${mark.next()} gluely roulette spin`);
        console.log(color.dim(`  ${data.rule}`));
      },
    };
  },

  ideas(args) {
    const ws = requireWorkspace();
    const [sub, id] = args._;
    const f = args.flags;
    if (sub === 'add') {
      allow(f, 'ideas add');
      const data = addIdea(ws, { text: f.text, spin: f.spin, slot: f.slot, segment: f.segment, channel: f.channel, impact: f.impact, confidence: f.confidence, effort: f.effort, by: f.by });
      return { data, render: () => line(true, `Kept as ${data.added.id}${data.added.ice ? ` (ICE ${data.added.ice})` : ''}`) };
    }
    if (sub === 'promote') {
      allow(f, 'ideas promote');
      const { as, by, ...rest } = f;
      delete rest.json;
      const data = promoteIdea(ws, id, { as, by, ...rest });
      return { data, render() { line(true, `${data.idea} is now bet ${data.bet}`); console.log(`${mark.next()} ${data.next}`); } };
    }
    if (sub === 'drop') {
      const data = dropIdea(ws, id, { why: f.why, by: f.by });
      return { data, render: () => line(true, `Dropped ${data.idea}`) };
    }
    if (sub && sub !== 'list') fail('usage', 'Usage: gluely ideas | add --text "..." | promote <id> --as <bet-id> | drop <id> --why "..."');
    const data = listIdeas(ws, { state: f.state, spin: f.spin });
    return {
      data,
      render() {
        if (!data.total) console.log(color.dim('No ideas yet. gluely roulette spin deals ten constraints to answer.'));
        for (const i of data.ideas) console.log(`${i.id}  ${String(i.ice ?? '-').padStart(5)}  ${i.state.padEnd(8)} ${i.text.slice(0, 90)}`);
      },
    };
  },

  automations(args) {
    const ws = requireWorkspace();
    const [sub = 'list', id] = args._;
    if (sub === 'new') {
      allow(args.flags, 'automations new');
      const data = newAutomation(ws, id, args.flags);
      return { data, render() { line(true, `Written to ${data.file}`); printIssues(data.issues); } };
    }
    if (!['list', 'validate'].includes(sub)) fail('usage', 'Usage: gluely automations [list | validate | new <id> --kind manual --what "..." --steps "a | b"]');
    const data = listAutomations(ws);
    const failed = data.issues.some((i) => i.level === 'error');
    return {
      data: { ok: !failed, ...data },
      exit: sub === 'validate' && failed ? 1 : 0,
      render() {
        if (!data.automations.length) console.log(color.dim('Nothing recorded yet. Manual ways count: gluely automations new <id> --kind manual --what "..." --steps "a | b"'));
        for (const a of data.automations) console.log(`${String(a.id).padEnd(26)} ${String(a.kind).padEnd(9)} ${String(a.status).padEnd(8)} ${color.dim(a.what || '')}`);
        if (sub === 'validate') { line(!failed, failed ? 'Automations need fixing' : 'Automations are valid'); printIssues(data.issues); }
      },
    };
  },

  playbook(args) {
    const ws = requireWorkspace();
    if (args._[0] && args._[0] !== 'build') fail('usage', 'Usage: gluely playbook build');
    const data = writePlaybook(ws);
    return {
      data,
      render() {
        line(true, `Playbook rebuilt: ${data.files.join(', ')}`);
        console.log(color.dim(`  ${data.working.length} working, ${data.running.length} running, ${data.dead.length} dead.`));
        for (const d of data.needs_a_decision) console.log(`${mark.warn()} ${d.id}: ${d.recommend.replace(/_/g, ' ')}`);
        console.log(`${mark.next()} ${data.next}`);
      },
    };
  },

  search(args) {
    const ws = requireWorkspace();
    const f = args.flags;
    const data = search(ws, args._.join(' '), { type: f.type, segment: f.segment, channel: f.channel, bet: f.bet, competitor: f.competitor, since: f.since, limit: f.limit });
    return {
      data,
      render() {
        if (!data.total) console.log(color.dim('Nothing found.'));
        for (const h of data.hits) console.log(`${h.type.padEnd(11)} ${color.bold(h.id)}  ${color.dim(`${h.file}:${h.line}`)}\n    ${h.snippet}`);
        if (data.total > data.hits.length) console.log(color.dim(`  and ${data.total - data.hits.length} more. Narrow it with --type, --segment or --since.`));
      },
    };
  },

  map() {
    const data = buildMap(requireWorkspace());
    return {
      data,
      render() {
        console.log(color.bold('Where everything lives'));
        for (const [folder, what] of Object.entries(data.folders)) console.log(`  ${folder.padEnd(14)} ${color.dim(what)}`);
        console.log();
        for (const [type, t] of Object.entries(data.types)) console.log(`  ${String(t.count).padStart(4)} ${type.padEnd(12)} ${color.dim(t.where)}`);
        console.log(`${mark.next()} ${data.find}`);
      },
    };
  },

  retract(args) {
    const data = retract(requireWorkspace(), args._[0], { why: args.flags.why, by: args.flags.by });
    return { data, render: () => line(true, `${data.retracted} no longer counts. ${data.note}`) };
  },

  export(args) {
    const ws = requireWorkspace();
    const rows = exportAll(ws);
    const out = args.flags.out;
    if (out) {
      const file = path.resolve(ws, out);
      const inside = path.relative(ws, file);
      if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) fail('bad_path', '--out must be a file inside the workspace, for example exports/ledgers.ndjson.');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
      const data = { file: inside, rows: rows.length, format: 'ndjson: one JSON row per line, each with the ledger it came from' };
      return { data, render: () => line(true, `${data.rows} rows written to ${data.file}. Load it into any database.`) };
    }
    return { data: { rows }, render: () => console.log(rows.map((r) => JSON.stringify(r)).join('\n')) };
  },

  demo(args) {
    const data = seedDemo(args._[0], { noGit: args.flags['no-git'] });
    return {
      data,
      render() {
        line(true, `A made-up company, ${data.company}, now lives at ${data.dir}`);
        console.log(color.dim(`  ${data.seeded.bets} bets, ${data.seeded.measurements} measurements, ${data.seeded.talks} talks, ${data.seeded.revenue} revenue rows. Every name in it is invented.`));
        for (const step of data.try) console.log(`${mark.next()} ${step}`);
      },
    };
  },
};
