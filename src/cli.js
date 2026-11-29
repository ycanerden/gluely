import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { addCase, checkCompany, checkDraft, pendingCases, runTests, submitAnswer } from './brain-tests.js';
import { scanContext } from './context.js';
import { estimateCost, setAssumptions, setPrice } from './cost.js';
import { buildDashboard, DEFAULT_OUT, writeDashboard } from './dashboard.js';
import { renderDashboardPage } from './dashboard-page.js';
import { diagnose } from './doctor.js';
import { buildFlow, renderFlow } from './flow.js';
import { initWorkspace } from './init.js';
import { buildBrief, changes, copyWorkspace, mergeInput, pick, readJsonInput, relabel, removeCopy, renderBrief, snapshot } from './agent.js';
import { booleanFlags, CATALOG, describe, EXIT_CODES, GLOBAL_FLAGS, group, GROUPS, nearest, repeatFlags, resolve, subcommands, usage } from './catalog.js';
import { labCommands } from './lab-cli.js';
import { begin, request } from './once.js';
import { addTool, loadLibrary, loadPlaybooks, toolsForJob } from './library.js';
import { addEntry, dropEntry, learn, listEntries, logCorrection, promoteEntry, recall } from './log.js';
import { color, fail, GluelyError, mark, printIssues } from './output.js';
import { guardFile } from './guard.js';
import { validatePlays } from './plays.js';
import { answerStep, nextStep, startPlay } from './playbooks.js';
import { serve } from './mcp.js';
import { startStudio } from './studio.js';
import { work } from './worker.js';
import { addResult, judgePlay, renderJudgement } from './results.js';
import { planWaterfall, recordTest, renderWaterfall } from './waterfall.js';
import { advance, answerTask, listRuns, nextTasks, pendingApproval, planRun, runTrace, startRun, stopRun } from './run.js';
import { confirmRunApproval, renderPlan, renderRun } from './run-ui.js';
import { loadPrices } from './cost.js';
import { HOSTS, installSkills, listSkills } from './skills.js';
import { loadStack, setStack } from './stack.js';
import { CHANNELS } from './vocab.js';
import { beside, Cancelled, interactive, mascot, say } from './ui.js';
import { confirmApproval, costFlow, pickPlaybook, renderCost, walkPlay } from './walk.js';
import { installInfo, updateGluely } from './update.js';
import { contextVersion, findWorkspace, GLUELY_ROOT, parseCsv, requireWorkspace } from './workspace.js';

const VERSION = JSON.parse(fs.readFileSync(path.join(GLUELY_ROOT, 'package.json'), 'utf8')).version;
// Which flags stand alone and which may repeat is read from the catalog.
const BOOLEAN_FLAGS = booleanFlags();
const MULTI_FLAGS = repeatFlags();
const KNOWN_FLAGS = new Set([...Object.keys(GLOBAL_FLAGS), 'version', ...CATALOG.flatMap((entry) => Object.keys(entry.flags))]);
// These shape the call and never reach a command.
const CALL_FLAGS = ['dry-run', 'args', 'key', 'pick', 'workspace', 'help', 'version'];
const SERVERS = new Set(['studio', 'worker', 'mcp']);

const HELP = `gluely ${VERSION}: an open-source GTM brain. Your agent thinks. Gluely remembers and checks.

Start
  gluely init <dir> --company <name> [--market b2b|b2c|both] [--motion m]   create your private workspace
  gluely                                                         your home screen
  gluely doctor                                                  where you stand and what to do next
  gluely flow                                                    the loop, drawn from real state
  gluely dashboard [--out <file>] [--weeks 26]                   the loop's numbers on one page you open in a browser

The lab: bets, logs and the playbook
  gluely bets plan --baseline 3% --target 8% [--pace 50]         can this bet be answered at all, and how long would it take?
  gluely bets new <id> --segment <s> --channel <c> --metric <m> --baseline 3% --target 8% --deadline <day>
  gluely bets start <id> [--started <day>] | measure <id> --n <tries> --hits <n>   fix the design, then add what happened
  gluely bets judge <id> | close <id> --verdict <v> --why <w>    the arithmetic, then a person's call
  gluely bets | scoreboard                                       every bet, and the channel by segment grid
  gluely segments | channels | competitors | personas            the map bets are placed on. add <id> writes a draft
  gluely competitors saw <id> --what pricing --text <t> | check <id>   what a competitor did, and what is stale
  gluely talk add --with customer --summary <s> [--pain ..] [--objection ..] [--quote ..]   log any conversation
  gluely talk themes                                             what keeps coming up, and from how many accounts
  gluely revenue add --type won --account <a> --amount <n>       customers and money, credited to a channel and a bet
  gluely roulette spin | ideas [add | promote <id> --as <bet>]   ten constraints for stupid ideas. One must be tried
  gluely automations [new <id> --kind manual --steps "a | b"]    how the work gets done, by hand or by machine
  gluely playbook build                                          rebuild playbook/PLAYBOOK.md from everything above
  gluely next                                                    what needs doing this week, most urgent first
  gluely bets set <id> ... | reopen <id> --why <w>               change a draft, or reopen a closed bet
  gluely import <talks|revenue|measurements> <file.csv>          bring history in from a spreadsheet, all rows or none
  gluely search "<words>" | map                                  find anything, or see where everything lives
  gluely retract <row-id> --why <w> | export [--out <file>]      correct a ledger row, or dump every ledger
  gluely demo <dir>                                              a made-up company with months of history, to look around

Brain
  gluely context check | version                                 is the context filled and valid?
  gluely plays start [playbook] [--as id]                        set up a play, one question at a time
  gluely plays next <id> | answer <id> <step> <value>            the same steps, for agents
  gluely plays list | validate | new <id>                        hypotheses with kill rules
  gluely playbooks                                               example plays to start from
  gluely check draft --channel <c> (--text <t> | --file <f>)     test a draft against your voice
  gluely check company <domain>                                  is this company excluded?
  gluely guard <list.csv> [--to <tool>] [--customers <csv>]      sort a list before it leaves: clear, to owners, held

Tests
  gluely test                                                    run tests and compare context versions
  gluely test pending                                            cases waiting for your agent
  gluely test submit <id> <answer> --by <agent/model>            record your agent's answer
  gluely test add --kind <k> --input <t> --expect <e>            turn a correction into a test

Learning
  gluely log                                                     every decision and correction
  gluely log add --kind <k> --area <a> --text <t> [--why <w>]    keep a decision or human input
  gluely log add --kind correction --area voice --before <b> --after <a>   keep an edit
  gluely recall --area <a> [--scope <person>]                    lessons to read before writing
  gluely learn                                                   what keeps coming up
  gluely log promote <id> --to <file> | drop <id> --why <why>    close a lesson

Results
  gluely results <play>                                          what a play produced, and keep or kill
  gluely results add <play> --touches <n> --positive <n> [--replies n] [--meetings n] [--spent n] [--placement inbox|spam] [--on YYYY-MM-DD]

Cost
  gluely cost <play> [--fit 30%] [--touches 2] [--checks 1]      estimate before spending credits
  gluely cost price <tool> --job <j> --each <n> | --credits <n>  add your own price
  gluely cost approve <play>                                     a person approves the estimate

Tools
  gluely stack                                                   the tools you use, by layer
  gluely stack set <layer> <any tool name>                       name a tool. Any tool works
  gluely tools [job]                                             the tool library, by job
  gluely tools add <name> --job <job> [--access <kind>]          add your own tool
  gluely waterfall <job> [--tools "A, B"]                        order your tools by your own price and tests
  gluely waterfall test <tool> --job <j> --tried 20 --right <n> [--wrong n] [--unprovable n]   a blind test

Run
  gluely run <play> --input <list.csv> --plan                    what a run would do and cost at most, before anything runs
  gluely run <play> --input <list.csv> [--limit n]               run the play's workflow over a list
  gluely runs [--play id] | status <run>                         every run, or one run step by step
  gluely runs next <run> | answer <run> <row> <text>             agent steps: read the rows, answer each
  gluely runs approve <run> [--reject 2,5]                       a person approves spending, or rows before a send
  gluely runs continue <run> | stop <run>                        carry on after an answer or approval, or stop

Skills
  gluely skills list | install [--host claude,cursor]            the GTM skill pack

Worker
  gluely worker [--every 30] [--pull] [--once]                    keeps runs moving: schedules, retries, and tells you when one waits

Studio
  gluely studio [--port 4600] [--workspace <dir>]                your plays, workflows and runs in a browser, on this machine only

Gluely itself
  gluely update                                                  get the latest Gluely, with git. Your workspace is not touched

Agents
  gluely brief                                                   the rules, where things stand and what is waiting. Read it first
  gluely commands [command]                                      every command and its inputs, as data
  gluely batch [file]                                            many commands from a file or stdin. All of them or none
  gluely mcp [--workspace <dir>]                                 the same commands as MCP tools, over stdio

Every command takes --json (or GLUELY_JSON=1), --args <json | @file | ->, --pick <fields> and --workspace <dir>.
Every write takes --dry-run, --key <name> and --by <who>. gluely <command> --help shows its inputs.
Exit codes: 0 done, 1 the answer is no, 2 fix the call, 3 only a person may do this.

Gluely never calls a model, never spends without a person's approval, and never sends anything a person hasn't approved.`;

export function parseArgs(argv) {
  const parsed = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { parsed._.push(arg); continue; }
    const body = arg.slice(2);
    const eq = body.indexOf('=');
    // "--by me" quoted as one word reaches us as a single argument.
    if (eq === -1 && /\s/.test(body)) fail('usage', `"${arg}" arrived as one word.`, `Pass the flag and its value as two words, or as --${body.split(/\s+/)[0]}=<value>.`);
    const set = (key, value) => {
      if (parsed.flags[key] === undefined) parsed.flags[key] = value;
      else if (MULTI_FLAGS.has(key)) parsed.flags[key] = [].concat(parsed.flags[key], value);
      // The last one used to win without a word. Two values for one flag is a mistake to hear about.
      else fail('usage', `--${key} was given twice. It takes one value.`);
    };
    if (eq > -1) set(body.slice(0, eq), body.slice(eq + 1));
    else if (BOOLEAN_FLAGS.has(body)) parsed.flags[body] = true;
    else if (i + 1 >= argv.length) { if (KNOWN_FLAGS.has(body)) fail('usage', `--${body} needs a value.`); parsed.flags[body] = true; }
    // `--why --by me` is a forgotten value, not a reason that reads "--by".
    else if (/^--[a-z]/.test(argv[i + 1]) && KNOWN_FLAGS.has(argv[i + 1].slice(2).split('=')[0])) { if (KNOWN_FLAGS.has(body)) fail('usage', `--${body} needs a value.`); parsed.flags[body] = true; }
    else set(body, argv[++i]);
  }
  return parsed;
}

const spawnOpen = (url) => spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
const activeWorkspace = () => (process.env.GLUELY_WORKSPACE ? requireWorkspace() : findWorkspace());
const line = (ok, text) => console.log(`${ok ? mark.ok() : mark.bad()} ${text}`);

// Each command returns { data, render, exit }. `render` is skipped under --json.
export const commands = {
  init(args) {
    const data = initWorkspace({
      dir: args._[0],
      company: args.flags.company,
      domain: args.flags.domain,
      motion: args.flags.motion,
      market: args.flags.market,
      noGit: args.flags['no-git'],
      noSkills: args.flags['no-skills'],
    });
    return {
      data,
      render() {
        line(true, `Brain created at ${data.dir}`);
        const rel = path.relative(process.cwd(), data.dir) || '.';
        console.log(`\n${mark.next()} cd ${rel.startsWith(`..${path.sep}..`) ? data.dir : rel}`);
        console.log(`${mark.next()} Open your agent there and run ${color.bold('/setup-gluely')}`);
      },
    };
  },

  doctor() {
    const data = { ...diagnose(requireWorkspace()), install: installInfo() };
    return {
      data,
      render() {
        console.log(color.bold(`Gluely doctor: ${data.company.name || 'workspace'}`));
        for (const check of data.checks) line(check.ok, `${check.name.padEnd(11)} ${color.dim(check.detail)}`);
        console.log();
        printNext(data.next, '');
        printUpdate(data.install, '');
      },
    };
  },

  flow() {
    const state = diagnose(requireWorkspace());
    const data = buildFlow(state);
    return { data, render: () => console.log(renderFlow(data, state.company.name)) };
  },

  dashboard(args) {
    const ws = requireWorkspace();
    const data = buildDashboard(ws, { weeks: args.flags.weeks ?? 26 });
    data.file = writeDashboard(ws, data, args.flags.out || DEFAULT_OUT, renderDashboardPage);
    return {
      data,
      render() {
        line(true, `Dashboard written to ${data.file}`);
        console.log(color.dim(`  ${data.totals.touches} touches, ${data.plays.length} plays, ${data.log.length ? 'recent decisions' : 'no decisions yet'}. Open it in any browser.`));
      },
    };
  },

  update() {
    const data = updateGluely();
    return {
      data,
      render() {
        if (!data.updated) { line(true, `Gluely ${data.to.version} (${data.to.commit}) is already the latest.`); return; }
        line(true, `Gluely updated from ${data.from.commit} to ${data.to.commit}`);
        for (const change of data.changes.slice(0, 12)) console.log(`  ${mark.next()} ${change}`);
        if (data.changes.length > 12) console.log(color.dim(`  and ${data.changes.length - 12} more`));
        if (data.needs_install) console.log(`${mark.warn()} Dependencies changed. Run ${color.cyan('npm install')} in ${data.root}`);
        console.log(color.dim('  Your workspace was not touched. Run gluely skills install there to refresh the skills.'));
      },
    };
  },

  context(args) {
    const ws = requireWorkspace();
    if (args._[0] === 'version') {
      const data = contextVersion(ws);
      return { data, render: () => console.log(data.version) };
    }
    if (args._[0] !== 'check') fail('usage', 'Usage: gluely context check | version');
    const data = scanContext(ws);
    const failed = data.issues.some((i) => i.level === 'error');
    return {
      data: { ok: !failed, ...data },
      exit: failed ? 1 : 0,
      render() {
        const s = data.summary;
        line(!failed, `${s.total} context files: ${s.confirmed} confirmed, ${s.draft} draft, ${s.template} templates`);
        if (s.hunches) console.log(`  ${s.hunches} ${s.hunches === 1 ? 'claim is' : 'claims are'} still a hunch. Plays can't lean on ${s.hunches === 1 ? 'it' : 'them'} yet`);
        printIssues(data.issues);
      },
    };
  },

  async plays(args) {
    const ws = requireWorkspace();
    const sub = args._[0] || 'list';
    if (sub === 'new') return newPlay(ws, args._[1]);
    if (sub === 'start') return startCommand(ws, args);
    if (sub === 'next') {
      if (!args._[1]) fail('usage', 'Usage: gluely plays next <id>');
      const data = nextStep(ws, args._[1]);
      return { data, render: () => renderStep(data) };
    }
    if (sub === 'answer') {
      const [, id, step, ...value] = args._;
      if (!id || !step) fail('usage', 'Usage: gluely plays answer <id> <step> <value> --by <agent/model>');
      const data = answerStep(ws, id, step, value.join(' '), args.flags.by);
      return { data, render: () => { line(true, `Saved ${step}: ${data.saved.value}`); renderStep(data.next); } };
    }
    if (!['list', 'validate'].includes(sub)) fail('usage', 'Usage: gluely plays start | next | answer | list | validate | new <id>');
    const data = validatePlays(ws);
    const failed = data.issues.some((i) => i.level === 'error');
    return {
      data: { ok: !failed, ...data },
      exit: sub === 'validate' && failed ? 1 : 0,
      render() {
        if (!data.plays.length) console.log(color.dim('No plays yet.'));
        for (const play of data.plays) {
          console.log(`${String(play.id).padEnd(24)} ${String(play.status).padEnd(8)} ${color.dim(play.signal || '')}`);
        }
        if (sub === 'validate') { line(!failed, failed ? 'Plays need fixing' : 'Plays are valid'); printIssues(data.issues); }
      },
    };
  },

  guard(args) {
    const ws = requireWorkspace();
    const data = guardFile(ws, args._[0], { to: args.flags.to, by: args.flags.by, customers: args.flags.customers });
    return {
      data,
      render() {
        line(true, `${data.total} rows${data.to ? ` before ${data.to}` : ''}: ${data.counts.clear} clear, ${data.counts.owner} to owners, ${data.counts.held} held`);
        for (const warning of data.warnings) console.log(`  ${mark.warn()} ${warning}`);
        for (const row of data.rows.slice(0, 20)) console.log(`  ${row.bucket === 'held' ? mark.bad() : mark.next()} line ${row.line}: ${row.reason}`);
        if (data.rows.length > 20) console.log(color.dim(`  and ${data.rows.length - 20} more in the files below`));
        for (const [bucket, file] of Object.entries(data.files)) console.log(`  ${bucket.padEnd(5)} ${color.dim(file)}`);
        if (data.counts.clear) console.log(`${mark.next()} Only ${data.files.clear} may go to an outside tool.`);
      },
    };
  },

  waterfall(args) {
    const ws = requireWorkspace();
    const { job, tried, right, wrong, unprovable, by, tools } = args.flags;
    const data = args._[0] === 'test'
      ? recordTest(ws, args._.slice(1).join(' '), { job, tried, right, wrong, unprovable, by })
      : args._[0] ? planWaterfall(ws, args._[0], { tools }) : fail('usage', 'Usage: gluely waterfall <job> [--tools "A, B"] | gluely waterfall test <tool> --job <job> --tried 20 --right <n>');
    return { data, render: () => renderWaterfall(data, { color, line, mark }, loadPrices(ws).currency) };
  },

  results(args) {
    const ws = requireWorkspace();
    const sub = args._[0];
    const id = sub === 'add' ? args._[1] : sub;
    if (!id) fail('usage', 'Usage: gluely results <play> | gluely results add <play> --touches <n> --positive <n>');
    const data = sub === 'add' ? addResult(ws, id, args.flags) : judgePlay(ws, id);
    return {
      data,
      render() {
        if (data.added) line(true, `Added ${data.added.touches} touches to ${id} on ${data.added.on}`);
        for (const warning of data.warnings || []) console.log(`${mark.warn()} ${warning}`);
        renderJudgement(data, { color, line });
      },
    };
  },

  check(args) {
    const ws = requireWorkspace();
    if (args._[0] === 'company') {
      if (!args._[1]) fail('usage', 'Usage: gluely check company <domain>');
      const data = checkCompany(ws, args._[1]);
      return {
        data,
        exit: data.blocked ? 1 : 0,
        render: () => line(!data.blocked, data.blocked ? `${data.domain} is excluded: ${data.reason}` : `${data.domain} is not on your exclusion list`),
      };
    }
    if (args._[0] !== 'draft') fail('usage', 'Usage: gluely check draft --channel <c> (--text <t> | --file <f>) | gluely check company <domain>');
    const { channel, text, file } = args.flags;
    if (!CHANNELS.includes(channel)) fail('usage', `--channel must be one of ${CHANNELS.join(', ')}.`);
    const draft = text ?? (file && fs.readFileSync(file, 'utf8'));
    if (!draft) fail('usage', 'Pass --text or --file.');
    const data = checkDraft(ws, draft, channel);
    return {
      data,
      exit: data.pass ? 0 : 1,
      render() {
        line(data.pass, data.pass ? `Draft passes (${data.words} words)` : 'Draft breaks your voice rules');
        for (const v of data.violations) console.log(`  ${mark.bad()} ${v}`);
      },
    };
  },

  test(args) {
    const ws = requireWorkspace();
    const sub = args._[0];
    if (sub === 'pending') {
      const data = pendingCases(ws);
      return {
        data,
        render() {
          console.log(`${data.cases.length} cases waiting for your agent ${color.dim(`(context ${data.context_version})`)}`);
          for (const c of data.cases) console.log(`  ${c.id}  ${color.dim(`${c.kind}: ${String(c.input).slice(0, 60)}`)}`);
        },
      };
    }
    if (sub === 'submit') {
      const data = submitAnswer(ws, { id: args._[1], answer: args._[2], by: args.flags.by });
      return { data, render: () => line(true, `Recorded ${data.answer} for ${data.case_id} under context ${data.context_version}`) };
    }
    if (sub === 'add') {
      const { kind, input, expect, channel, why } = args.flags;
      const data = addCase(ws, { kind, input, expect, channel, why });
      logCorrection(ws, data, args.flags.by);
      return { data, render: () => line(true, `Correction saved as test ${data.id}`) };
    }
    if (sub) fail('usage', 'Usage: gluely test [pending | submit | add]');
    const data = runTests(ws);
    const r = data.reasoned;
    const incomplete = r.pending.length > 0 || r.wrong.length > 0;
    return {
      data,
      exit: !data.passed || (args.flags.strict && incomplete) ? 1 : 0,
      render() {
        console.log(color.bold('Brain tests') + color.dim(`   context ${data.context_version}`));
        line(!data.deterministic.failed.length, `Rule tests   ${data.deterministic.passed}/${data.deterministic.total}`);
        for (const f of data.deterministic.failed) console.log(`  ${mark.bad()} ${f.id}: expected ${f.expect}, got ${f.actual}${f.detail ? ` (${f.detail})` : ''}`);
        const compare = r.previous ? color.dim(`   was ${r.previous.correct}/${r.previous.answered} on ${r.previous_version}`) : '';
        line(!r.regressions.length, `Agent tests  ${r.correct}/${r.answered} correct${compare}`);
        for (const w of r.wrong) console.log(`  ${mark.bad()} ${w.id}: answered ${w.answered}, expected ${w.expected} (${w.by})`);
        for (const id of r.regressions) console.log(`  ${mark.bad()} ${id} got worse under this context`);
        for (const id of r.improved) console.log(`  ${mark.ok()} ${id} got better under this context`);
        if (r.pending.length) console.log(`${mark.next()} ${r.pending.length} waiting for your agent: run /gtm-mode`);
        for (const bad of data.invalid) console.log(`  ${mark.bad()} ${bad.file}: ${bad.id || 'case'} ${bad.problem}`);
      },
    };
  },

  stack(args) {
    const ws = requireWorkspace();
    if (args._[0] === 'set') {
      const data = setStack(ws, args._[1], args._.slice(2).join(' '));
      return { data, render: () => line(true, `${data.layer} is ${data.tool}`) };
    }
    if (args._[0]) fail('usage', 'Usage: gluely stack | gluely stack set <layer> <any tool name>');
    const data = loadStack(ws);
    return {
      data,
      render() {
        console.log(color.bold('Your stack') + color.dim('   any tool works'));
        for (const layer of data.layers) {
          const hint = color.dim(`for example ${layer.options.slice(0, 3).join(', ')}`);
          console.log(`${layer.label.padEnd(13)} ${layer.tool || hint}`);
        }
      },
    };
  },

  tools(args) {
    if (args._[0] === 'add') {
      const data = addTool(requireWorkspace(), { name: args._.slice(1).join(' '), job: args.flags.job, access: args.flags.access });
      return { data, render: () => line(true, `${data.name} is in your library for ${data.jobs[0]}`) };
    }
    const ws = activeWorkspace();
    const library = loadLibrary(ws);
    const yours = ws ? loadStack(ws).layers.map((l) => l.tool).filter(Boolean) : [];
    const jobs = args._[0] ? [args._[0]] : Object.keys(library.jobs);
    const data = {
      note: 'Listed alphabetically, with your own tools first. Gluely ranks nobody and any tool works.',
      jobs: jobs.map((job) => ({ job, label: library.jobs[job], tools: toolsForJob(ws, job, yours) })),
    };
    return {
      data,
      render() {
        console.log(color.bold('Tool library') + color.dim('   listed alphabetically, nobody is ranked, any tool works'));
        for (const group of data.jobs) {
          console.log(`\n${color.bold(group.label)} ${color.dim(group.job)}`);
          if (args._[0]) for (const tool of group.tools) console.log(`  ${tool.name.padEnd(22)} ${tool.yours ? color.green('yours  ') : '       '}${color.dim(tool.hint)}`);
          else console.log(`  ${group.tools.map((t) => (t.yours ? color.green(t.name) : t.name)).join(', ')}`);
        }
        console.log(`\n${mark.next()} ${color.dim('gluely tools <job> shows the details. gluely tools add puts your own in.')}`);
      },
    };
  },

  playbooks() {
    const data = { playbooks: loadPlaybooks().map(({ id, name, summary, steps }) => ({ id, name, summary, steps: steps.length })) };
    return {
      data,
      render() {
        console.log(color.bold('Playbooks') + color.dim('   start one with gluely plays start <id>'));
        for (const book of data.playbooks) console.log(`  ${book.id.padEnd(15)} ${book.name.padEnd(22)} ${color.dim(book.summary)}`);
      },
    };
  },

  async cost(args) {
    const ws = requireWorkspace();
    const sub = args._[0];
    if (sub === 'price') {
      const { job, each, credits, monthly, currency, by } = args.flags;
      const data = setPrice(ws, { tool: args._.slice(1).join(' '), job, each, credits, monthly, currency, by, creditPrice: args.flags['credit-price'], creditsLeft: args.flags['credits-left'] });
      return { data, render: () => line(true, `Saved your price for ${data.tool}`) };
    }
    if (sub === 'approve') {
      if (!args._[1]) fail('usage', 'Usage: gluely cost approve <play>');
      if (!interactive() || args.flags.json) fail('needs_a_person', 'Only a person can approve spending.', `Ask them to run gluely cost approve ${args._[1]} in a terminal.`);
      const data = await confirmApproval(ws, args._[1]);
      return { data, render() {}, exit: data.can_spend ? 0 : 1 };
    }
    if (!sub) fail('usage', 'Usage: gluely cost <play> | price <tool> | approve <play>');
    setAssumptions(ws, sub, args.flags);
    if (interactive() && !args.flags.json) {
      const data = await costFlow(ws, sub);
      return { data, render() {}, exit: data.can_spend ? 0 : 1 };
    }
    const data = estimateCost(ws, sub);
    return { data, render: () => renderCost(data), exit: data.can_spend ? 0 : 1 };
  },

  log(args) {
    const ws = requireWorkspace();
    const sub = args._[0];
    if (sub === 'add') {
      const { kind, area, text, why, before, after, scope, play, by, from, on } = args.flags;
      const data = addEntry(ws, { kind, area, text, why, before, after, scope, play, by, on, source: from || 'human' });
      return { data, render: () => line(true, `Kept as ${data.id}`) };
    }
    if (sub === 'promote') {
      const data = promoteEntry(ws, args._[1], args.flags.to);
      return { data, render: () => line(true, `${data.id} now lives in ${data.to}`) };
    }
    if (sub === 'drop') {
      const data = dropEntry(ws, args._[1], args.flags.why);
      return { data, render: () => line(true, `Dropped ${data.id}`) };
    }
    if (sub) fail('usage', 'Usage: gluely log [add | promote <id> | drop <id>]');
    const { kind, area, play, scope, limit } = args.flags;
    const data = listEntries(ws, { kind, area, play, scope, limit: limit ? Number(limit) : undefined });
    return {
      data,
      render() {
        if (!data.total) console.log(color.dim('Nothing logged yet. Decisions land here as you go.'));
        for (const e of data.entries) {
          const state = e.state === 'open' ? '' : color.dim(` ${e.state}`);
          console.log(`${color.dim(e.at.slice(0, 10))} ${e.id}  ${e.kind.padEnd(10)} ${e.area.padEnd(9)} ${e.text}${state}`);
        }
      },
    };
  },

  recall(args) {
    const { area, scope, play, limit } = args.flags;
    const data = recall(requireWorkspace(), { area, scope, play, limit: limit ? Number(limit) : undefined });
    return {
      data,
      render() {
        console.log(color.bold(`Lessons for ${data.area}`) + (data.read_first ? color.dim(`   read ${data.read_first} first`) : ''));
        if (!data.lessons.length) console.log(color.dim('No lessons yet.'));
        for (const l of data.lessons) console.log(`  ${l.after ? `${l.before} ${color.dim('became')} ${l.after}` : l.text}${l.why ? color.dim(`  because ${l.why}`) : ''}`);
      },
    };
  },

  learn() {
    const data = learn(requireWorkspace());
    return {
      data,
      render() {
        console.log(color.bold('What your brain has learned') + color.dim(`   ${data.decisions} decisions, ${data.promoted} lessons promoted, ${data.dropped} dropped`));
        if (!data.open) console.log(color.dim('Nothing is waiting. New corrections and inputs land here.'));
        for (const group of data.areas) {
          console.log(`\n${color.bold(group.area)} ${color.dim(`${group.open} open${group.home ? `, belongs in ${group.home}` : ''}`)}`);
          for (const e of group.entries) console.log(`  ${e.id}  ${e.text}${e.why ? color.dim(`  because ${e.why}`) : ''}`);
        }
        const removed = data.edits.keeps_removing.slice(0, 5);
        if (removed.length) console.log(`\n${color.bold('You keep removing')}  ${removed.map((w) => `"${w.word}" ${w.times}x`).join(', ')}`);
        const added = data.edits.keeps_adding.slice(0, 5);
        if (added.length) console.log(`${color.bold('You keep adding')}    ${added.map((w) => `"${w.word}" ${w.times}x`).join(', ')}`);
        if (data.open) console.log(`\n${mark.next()} Ask your agent to turn these into context changes and tests. You approve each one.`);
      },
    };
  },

  async run(args) {
    const ws = requireWorkspace();
    const play = args._[0];
    if (!play) fail('usage', 'Usage: gluely run <play> --input <list.csv> [--plan] [--limit n]');
    const { input, limit, by } = args.flags;
    const plan = args.flags.plan === true || args.flags.plan === 'true';
    if (plan) {
      let rows = null;
      if (input) {
        if (!fs.existsSync(path.resolve(input))) fail('missing_file', `No file at ${input}.`);
        rows = parseCsv(fs.readFileSync(path.resolve(input), 'utf8')).rows;
        if (limit) rows = rows.slice(0, Number(limit));
      }
      const data = planRun(ws, play, { rows, input });
      return { data, render: () => renderPlan(data), exit: ['ready', 'needs_approval'].includes(data.status) ? 0 : 1 };
    }
    const run = startRun(ws, play, { input, limit, by });
    const data = await advance(ws, run.id);
    return { data, render: () => renderRun(data) };
  },

  async runs(args) {
    const ws = requireWorkspace();
    const [sub, id, ...rest] = args._;
    if (!sub) {
      const data = { runs: listRuns(ws, { play: args.flags.play }).map((r) => ({ id: r.id, play: r.play, status: r.status, created: r.created, rows: r.rows.length, live: r.rows.filter((x) => !x.stopped).length, spent: r.spent })) };
      return {
        data,
        render() {
          if (!data.runs.length) console.log(color.dim('No runs yet. Start one with gluely run <play> --input <list.csv>.'));
          for (const r of data.runs) console.log(`${color.dim(r.created.slice(0, 10))} ${r.id}  ${r.play.padEnd(22)} ${r.status.replace(/_/g, ' ').padEnd(24)} ${r.live}/${r.rows} rows`);
        },
      };
    }
    if (sub === 'status') { const data = runTrace(ws, id); return { data, render: () => renderRun(data) }; }
    if (sub === 'continue') { const data = await advance(ws, id, { now: true }); return { data, render: () => renderRun(data) }; }
    if (sub === 'stop') { const data = stopRun(ws, id, { by: args.flags.by }); return { data, render: () => renderRun(data) }; }
    if (sub === 'next') {
      const data = nextTasks(ws, id, { limit: args.flags.limit });
      return {
        data,
        render() {
          if (!data.tasks.length) { console.log(data.next); return; }
          console.log(`${color.bold(data.step)}  ${data.left} rows waiting\n${data.ask}\n${color.dim(data.untrusted)}`);
          for (const t of data.tasks) console.log(`  ${String(t.row).padStart(3)}  ${color.dim(JSON.stringify(t.data))}`);
          console.log(`${mark.next()} ${data.answer}`);
        },
      };
    }
    if (sub === 'answer') {
      const { skip, why, by } = args.flags;
      const data = answerTask(ws, id, { row: rest[0], text: rest.slice(1).join(' ') || args.flags.text, skip, why, by });
      return { data, render: () => line(true, `Row ${data.row} answered. ${data.next}`) };
    }
    if (sub === 'approve') {
      if (!interactive() || args.flags.json) fail('needs_a_person', 'Only a person can approve a run.', `Ask them to run gluely runs approve ${id || '<run>'} in a terminal.`);
      const reject = args.flags.reject ? String(args.flags.reject).split(',').map((n) => n.trim()).filter(Boolean) : [];
      const data = await confirmRunApproval(ws, id, reject);
      return { data, render: () => data && renderRun(data) };
    }
    fail('usage', 'Usage: gluely runs [status | next | answer | approve | continue | stop] <run>');
  },

  skills(args) {
    const sub = args._[0] || 'list';
    if (sub === 'list') {
      const data = { skills: listSkills() };
      return {
        data,
        render() {
          for (const s of data.skills) console.log(`${s.name.padEnd(36)} ${color.dim(s.principle ? 'principle' : 'skill')}`);
        },
      };
    }
    if (sub !== 'install') fail('usage', 'Usage: gluely skills list | install [--host claude,cursor]');
    const hosts = args.flags.host ? args.flags.host.split(',') : Object.keys(HOSTS);
    for (const host of hosts) if (!HOSTS[host]) fail('bad_host', `Unknown host "${host}". Use ${Object.keys(HOSTS).join(', ')}.`);
    const data = installSkills(requireWorkspace(), hosts);
    return { data, render: () => line(true, `${data.count} skills installed for ${data.hosts.join(', ')}`) };
  },
};

Object.assign(commands, labCommands);

async function startCommand(ws, args) {
  const humans = interactive() && !args.flags.json;
  if (!args._[1] && !humans) fail('usage', 'Usage: gluely plays start <playbook> [--as id]', 'Run gluely playbooks --json to see them.');
  const playbook = args._[1] || await pickPlaybook();
  const id = args.flags.as || playbook;
  if (humans) {
    await walkPlay(ws, playbook, id);
    return { data: null, render() {} };
  }
  const data = startPlay(ws, playbook, id);
  return { data, render: () => renderStep(data) };
}

function renderStep(state) {
  if (state.done) { line(true, `${state.play} has every answer. Next: gluely cost ${state.play}`); return; }
  const { step } = state;
  console.log(`${state.number}/${state.total}  ${color.bold(step.ask)}\n${color.dim(step.why)}`);
  for (const option of step.options || []) console.log(`  ${option.value === option.label ? option.label : `${option.value}: ${option.label}`}`);
  console.log(`${mark.next()} gluely plays answer ${state.play} ${step.id} <value>`);
}

// A nudge, never a check: Gluely does not go online to see if it is behind.
function printUpdate(install, indent) {
  if (!install.remind) return;
  console.log(`${indent}${mark.warn()} ${color.dim(`This copy of Gluely is ${install.days_old} days old. Run`)} ${color.cyan('gluely update')} ${color.dim('for the latest.')}`);
}

// Commands sit on their own line, so the words around them can't be mistaken for one.
function printNext(next, indent) {
  console.log(`${indent}${mark.next()} ${color.bold(next.step)}`);
  console.log(`${indent}  ${next.command ? color.cyan(`$ ${next.command}`) : next.how}`);
}

function renderHome(state) {
  const ready = state.stack ? Object.values(state.stack).filter(Boolean) : [];
  const count = (status) => state.plays.filter((p) => p.status === status).length;
  const r = state.tests.reasoned;
  const d = state.tests.deterministic;
  const label = (text) => color.dim(text.padEnd(9));
  const info = [
    color.bold(`Gluely  ${state.company.name || 'your workspace'}`),
    color.dim(`context ${state.context_version}`),
    '',
    `${label('Stack')}${ready.length ? ready.join(', ') : 'no tools named yet'}`,
    `${label('Bets')}${state.lab.running} running, ${state.lab.won} won, ${state.lab.lost} lost, on ${state.lab.segments} segments and ${state.lab.channels} channels`,
    `${label('Plays')}${count('active')} active, ${count('draft')} draft`,
    `${label('Logged')}${state.lab.talks} talks, ${state.lab.measurements} measurements, ${state.lab.revenue_rows} revenue rows`,
    `${label('Tests')}${d.passed}/${d.total} rules, ${r.correct}/${r.answered} agent answers correct`,
    `${label('Learned')}${state.learning.open} open, ${state.learning.promoted} promoted, ${state.learning.decisions} decisions`,
  ];
  console.log();
  console.log(beside(mascot(), info));
  console.log();
  printNext(state.next, '  ');
  console.log();
  printUpdate(state.install, '  ');
  if (!state.context.template) say(`${color.bold('With your agent')}  open claude or cursor in this folder, then type ${color.cyan('/gtm-mode')}`);
  say(color.dim('More: gluely scoreboard, gluely playbook build, gluely search, gluely --help'));
  console.log();
}

function renderWelcome() {
  const info = [
    color.bold('Gluely'),
    'Glue for your GTM stack.',
    '',
    `${mark.next()} Create your brain: gluely init <dir> --company <name>`,
    color.dim('gluely --help shows everything.'),
  ];
  console.log();
  console.log(beside(mascot(), info));
  console.log();
}

function home() {
  const ws = activeWorkspace();
  if (!ws) return { data: { workspace: null, next: 'gluely init <dir> --company <name>' }, render: renderWelcome };
  const data = { ...diagnose(ws), install: installInfo() };
  return { data, render: () => renderHome(data) };
}

function newPlay(ws, id) {
  if (!id || !/^[a-z0-9-]+$/.test(id)) fail('usage', 'Usage: gluely plays new <id>. Use lowercase letters, numbers and dashes.');
  const target = path.join(ws, 'plays', `${id}.yaml`);
  if (fs.existsSync(target)) fail('exists', `plays/${id}.yaml already exists.`);
  const template = fs.readFileSync(path.join(ws, 'plays', '_template.yaml'), 'utf8');
  fs.writeFileSync(target, template.replace(/^id: .*$/m, `id: ${id}`));
  return { data: { file: `plays/${id}.yaml` }, render: () => line(true, `Created plays/${id}.yaml. Now write the hypothesis.`) };
}


// ---------- the agent's side of the CLI: brief, commands, checks, dry runs and batches ----------

const firstSentence = (text) => String(text).split(/(?<=\.)\s/)[0];

Object.assign(commands, {
  brief() {
    const data = buildBrief(activeWorkspace() ? path.resolve(activeWorkspace()) : null, VERSION);
    return { data, render: () => console.log(renderBrief(data)) };
  },

  commands(args) {
    const words = args._.flatMap((w) => String(w).trim().split(/\s+/)).filter(Boolean);
    if (words.length) {
      const found = resolve(words[0], words.slice(1));
      const members = group(words[0]);
      if (found && (found.words === 2 || members.length === 1)) {
        const data = describe(found.entry);
        return { data, render: () => console.log(helpFor(found.entry)) };
      }
      if (!members.length) {
        const close = nearest(words[0], [...new Set(CATALOG.map((e) => e.path[0]))]);
        fail('unknown_command', `No command "${words.join(' ')}".`, close ? `Did you mean gluely ${close}?` : 'Run gluely commands to see them all.');
      }
      const data = { commands: members.map(describe) };
      return { data, render: () => console.log(members.map((e) => `${usage(e)}\n  ${firstSentence(e.does)}`).join('\n')) };
    }
    const wanted = args.flags.group ? String(args.flags.group).toLowerCase() : null;
    const list = CATALOG.filter((e) => !wanted || e.group.toLowerCase() === wanted);
    if (!list.length) fail('bad_group', `No group "${args.flags.group}".`, `Groups: ${GROUPS.join(', ')}.`);
    const data = {
      gluely: VERSION,
      every_command_takes: Object.entries(GLOBAL_FLAGS).map(([flag, spec]) => ({ name: `--${flag}`, type: spec.type, description: spec.description })),
      exit_codes: EXIT_CODES,
      on_failure: { ok: false, error: { code: 'a stable word, such as unknown_flag', message: 'what went wrong', hint: 'what to do', fix: 'call, state or person', usage: 'how to call the command', did_you_mean: 'the nearest real flag or command, when there is one' } },
      commands: list.map((e) => ({ command: e.cli, ...(e.aliases ? { also: e.aliases } : {}), group: e.group, does: firstSentence(e.does), writes: Boolean(e.writes), ...(e.person ? { needs_a_person: true } : {}), usage: usage(e) })),
      more: 'gluely commands <command> --json gives the full inputs of one command, with types, choices and an example.',
    };
    return {
      data,
      render() {
        for (const name of GROUPS) {
          const members = list.filter((e) => e.group === name);
          if (!members.length) continue;
          console.log(`\n${color.bold(name)}`);
          for (const e of members) console.log(`  ${e.cli.padEnd(22)} ${e.person ? color.yellow('person') : e.writes ? 'writes' : color.dim('reads ')}  ${color.dim(firstSentence(e.does))}`);
        }
        console.log(`\n${mark.next()} gluely commands <command> shows its inputs. Add --json for data.`);
      },
    };
  },
});

function helpFor(entry) {
  const out = [usage(entry), '', entry.does];
  const rows = [
    ...Object.entries(entry.args).map(([name, spec]) => [`<${name}>`, spec]),
    ...Object.entries(entry.flags).map(([flag, spec]) => [`--${flag}`, spec]),
  ];
  if (rows.length) out.push('');
  for (const [name, spec] of rows) out.push(`  ${name.padEnd(18)} ${spec.description || ''}${spec.enum ? `: ${spec.enum.join(', ')}` : ''}${spec.required ? ' (required)' : ''}`);
  if (entry.eg) out.push('', `Example\n  ${entry.eg}`);
  out.push('', `Also takes --json, --args <json | @file | ->, --pick <fields>, --workspace <dir>${entry.writes && !entry.outside && !entry.person ? ', --dry-run, --key <name>, --by <who>' : ''}.`);
  if (entry.person) out.push('Only a person may run this, in a terminal.');
  return out.join('\n');
}

function printHelp(name, rest, found, json) {
  const members = name ? group(name) : [];
  if (!members.length) {
    if (json) console.log(JSON.stringify(commands.commands({ _: [], flags: {} }).data, null, 2));
    else console.log(HELP);
    return 0;
  }
  const one = found && (found.words === 2 || members.length === 1) ? found.entry : null;
  if (json) console.log(JSON.stringify(one ? describe(one) : { commands: members.map(describe) }, null, 2));
  else if (one) console.log(helpFor(one));
  else console.log(`${members.map((e) => `${usage(e)}\n  ${firstSentence(e.does)}`).join('\n')}\n\ngluely ${name} <command> --help shows the inputs of one.`);
  return 0;
}

// A GluelyError with something more for an agent to act on, such as the nearest real flag.
function problem(code, message, hint, more) {
  const error = new GluelyError(code, message, hint);
  error.more = more;
  return error;
}

// 2 means the call itself is wrong and can be fixed by changing it. 3 means a person has to do it.
// Everything else is 1: Gluely understood, and the answer is no.
const BROKEN_FILES = new Set(['bad_ledger', 'bad_log', 'bad_results', 'bad_tests', 'bad_test_file', 'bad_play', 'bad_bet']);
export const exitFor = (code) => (code === 'needs_a_person' ? 3
  : BROKEN_FILES.has(code) ? 1
    : /^(usage$|unknown_|bad_|missing_|empty_)/.test(code) || ['no_workspace', 'no_dry_run', 'not_in_batch'].includes(code) ? 2 : 1);
const fixFor = (code) => ({ 2: 'call', 3: 'person' }[exitFor(code)] || 'state');

function errorBody(error, entry) {
  return {
    code: error.code, message: error.message, ...(error.hint && !error.hint.startsWith('Usage: ') ? { hint: error.hint } : {}), fix: fixFor(error.code),
    ...(error.more || {}),
    ...(entry && exitFor(error.code) === 2 ? { command: entry.cli, usage: usage(entry) } : {}),
  };
}

// Check a call against the catalog before any of it runs: a subcommand that does not exist,
// a flag nobody reads, a flag given twice, and every missing input at once.
function inspect({ entry, words }, name, rest, flags) {
  const given = rest.slice(words - 1);
  const names = Object.keys(entry.args);
  const subs = subcommands(name);
  if (!names.length && given.length) {
    if (!subs.length) fail('usage', `gluely ${entry.cli} takes no arguments, and got "${given[0]}".`, `Usage: ${usage(entry)}`);
    const close = nearest(given[0], subs);
    throw problem('unknown_command', `gluely ${name} has no "${given[0]}".`, `It has: ${subs.join(', ')}.`, close ? { did_you_mean: `gluely ${name} ${close}` } : undefined);
  }
  const known = [...Object.keys(entry.flags), 'json', 'by'];
  for (const flag of Object.keys(flags)) {
    if (known.includes(flag)) continue;
    const close = nearest(flag, [...Object.keys(entry.flags), ...Object.keys(GLOBAL_FLAGS)]);
    throw problem('unknown_flag', `gluely ${entry.cli} has no --${flag}.`, close ? `Did you mean --${close}?` : `It takes: ${Object.keys(entry.flags).map((k) => `--${k}`).join(' ') || 'no flags of its own'}`, close ? { did_you_mean: `--${close}` } : undefined);
  }
  for (const [flag, value] of Object.entries(flags)) {
    if (Array.isArray(value) && !entry.flags[flag]?.repeat) fail('usage', `--${flag} was given ${value.length} times. gluely ${entry.cli} takes it once.`);
  }
  for (const [flag, value] of Object.entries(flags)) {
    if (entry.flags[flag]?.type !== 'number' || typeof value !== 'string' || value === '') continue;
    if (!/^(?:\d[\d, ]*\.?\d*|\.\d+)$/.test(value.trim())) fail('bad_number', `--${flag} must be a number of zero or more, in plain digits. It got "${value}".`);
  }
  const blank = (v) => v === undefined || v === '' || v === true;
  const missing = [
    ...names.filter((arg, i) => entry.args[arg].required && blank(given[i])).map((arg) => `<${arg}>`),
    ...Object.entries(entry.flags).filter(([flag, spec]) => spec.required && (spec.type === 'boolean' ? flags[flag] === undefined : blank(flags[flag]))).map(([flag]) => `--${flag}`),
  ];
  if (missing.length) fail('usage', `gluely ${entry.cli} needs ${missing.join(', ')}.`, `Usage: ${usage(entry)}`);
}

function useWorkspace(dir) {
  if (dir === true || !dir) fail('usage', '--workspace needs a folder.');
  const ws = path.resolve(String(dir));
  if (!fs.existsSync(path.join(ws, 'workspace.yaml'))) fail('no_workspace', `No workspace.yaml in ${ws}.`, 'Point --workspace at the folder gluely init made.');
  process.env.GLUELY_WORKSPACE = ws;
}

// Run one command the way a caller asked for it. Used by the command line, by a dry run and by a batch.
async function invoke(args) {
  const name = args._[0];
  if (!name) return home();
  if (!commands[name]) {
    const close = nearest(name, Object.keys(commands));
    throw problem('unknown_command', `Unknown command "${name}".`, close ? `Did you mean gluely ${close}?` : 'Run gluely commands to see them all.', close ? { did_you_mean: `gluely ${close}` } : undefined);
  }
  const found = resolve(name, args._.slice(1));
  const merged = args.flags.args === undefined ? args : mergeInput(args, readJsonInput(args.flags.args), found?.entry, found?.words ?? 1);
  const rest = merged._.slice(1);
  const flags = { ...merged.flags };
  for (const flag of CALL_FLAGS) delete flags[flag];
  if (flags.by === undefined && process.env.GLUELY_BY) flags.by = process.env.GLUELY_BY;
  if (found) inspect(found, name, rest, flags);
  else if (subcommands(name).length) fail('usage', `gluely ${name} needs one of: ${subcommands(name).join(', ')}.`, `Run gluely ${name} --help.`);
  begin(merged.flags.key);
  try {
    const out = await commands[name]({ _: rest, flags });
    if (request.duplicates.length && out.data && typeof out.data === 'object' && !Array.isArray(out.data)) {
      const differs = request.duplicates.some((d) => d.differs);
      out.data = {
        ...out.data, duplicate: true,
        note: `A row with the key "${request.key}" was already written, so nothing was added. The first row is returned.${differs ? ' What you sent this time differs from it and was NOT saved. To change a row, gluely retract <id> --why "<what was wrong>", then write it again under a new key.' : ''}`,
        ...(differs ? { differs: true } : {}),
      };
    }
    return out;
  } finally {
    begin(null);
  }
}

// Do something on a copy of the workspace, and say which files it touched.
async function onCopy(work) {
  const ws = requireWorkspace();
  const copy = copyWorkspace(ws);
  const real = process.env.GLUELY_WORKSPACE;
  const before = snapshot(copy);
  process.env.GLUELY_WORKSPACE = copy;
  try {
    const result = await work();
    return { result: relabel(result, copy, ws), would_change: changes(before, snapshot(copy)), fix: (data) => relabel(data, copy, ws) };
  } finally {
    if (real === undefined) delete process.env.GLUELY_WORKSPACE; else process.env.GLUELY_WORKSPACE = real;
    removeCopy(copy);
  }
}

const printChanges = (list) => {
  if (!list.length) console.log(color.dim('  No file would change.'));
  for (const c of list) console.log(`  ${mark.next()} ${c.file} ${color.dim(`would be ${c.change}${c.lines ? `, ${c.lines} ${c.lines === 1 ? 'line' : 'lines'}` : ''}`)}`);
};

async function rehearse(args) {
  const found = resolve(args._[0], args._.slice(1));
  const entry = found?.entry;
  // A read changes nothing, so there is nothing to rehearse.
  if (!entry?.writes) return invoke(args);
  if (entry.person) fail('needs_a_person', `gluely ${entry.cli} is a person's approval, so it has no dry run.`, `Ask them to run gluely ${entry.cli} in a terminal.`);
  if (entry.outside) fail('no_dry_run', `gluely ${entry.cli} reaches outside the workspace, so it has no dry run.`, entry.cli.startsWith('run') ? 'gluely run <play> --input <list.csv> --plan says what a run would do and cost, and runs nothing.' : undefined);
  let out;
  const { would_change } = await onCopy(async () => { out = await invoke(args); return null; }).then((r) => { out.data = r.fix(out.data); return r; });
  return {
    exit: out.exit,
    data: { dry_run: true, written: false, would_change, would_return: out.data },
    render() {
      console.log(color.bold('Dry run. Nothing was written. This is what would happen:'));
      out.render();
      printChanges(would_change);
    },
  };
}

// ---------- gluely batch ----------

function readBatch(file) {
  let text;
  if (!file || file === '-') text = fs.readFileSync(0, 'utf8');
  else if (!fs.existsSync(path.resolve(file))) fail('missing_file', `No file at ${file}.`);
  else text = fs.readFileSync(path.resolve(file), 'utf8');
  const trimmed = text.trim();
  if (!trimmed) fail('empty_batch', 'The batch holds no commands.', 'One JSON object per line: {"run": "talk add", "args": {"with": "customer", "summary": "..."}}');
  if (trimmed.startsWith('[')) {
    // One JSON list of commands. A list of plain words is one command, written as words.
    try { const list = JSON.parse(trimmed); if (Array.isArray(list) && list.some((item) => item && typeof item === 'object')) return list.map((item, i) => ({ item, line: i + 1 })); } catch { /* not one JSON list, so read it line by line */ }
  }
  return text.split('\n').map((raw, i) => ({ raw: raw.trim(), line: i + 1 })).filter((l) => l.raw && !l.raw.startsWith('#')).map(({ raw, line }) => {
    try { return { item: JSON.parse(raw), line }; } catch (error) { return fail('bad_batch', `Line ${line} is not valid JSON: ${error.message}`); }
  });
}

function toCall({ item, line }, n, batchFlags) {
  const bad = (why) => fail('bad_batch', `Command ${n} (line ${line}): ${why}`, 'Each is {"run": "<command>", "args": {...}, "key": "<name>"}, or a list of words such as ["talk", "add", "--with", "customer"].');
  let call;
  let input = {};
  if (Array.isArray(item)) call = parseArgs(item.map(String));
  else if (item && typeof item === 'object') {
    if (typeof item.run === 'string' && item.run.trim()) call = { _: item.run.trim().replace(/^gluely\s+/, '').split(/\s+/), flags: {} };
    else if (Array.isArray(item.argv)) call = parseArgs(item.argv.map(String));
    else bad('it has no "run".');
    if (item.args !== undefined && (typeof item.args !== 'object' || item.args === null || Array.isArray(item.args))) bad('"args" must be a JSON object.');
    input = item.args || {};
    if (item.key !== undefined) call.flags.key = String(item.key);
    if (item.by !== undefined) call.flags.by = String(item.by);
  } else bad('it is not a JSON object.');
  const wantsDry = (o) => o && (o['dry-run'] !== undefined || o.dry_run !== undefined);
  if (wantsDry(call.flags) || wantsDry(input) || (!Array.isArray(item) && wantsDry(item))) bad('a dry run covers the whole batch, not one command in it. Run gluely batch --dry-run.');
  const [name, ...rest] = call._;
  const found = resolve(name, rest);
  if (name === 'batch' || SERVERS.has(name) || found?.entry.outside || found?.entry.person) {
    throw problem('not_in_batch', `Command ${n} (line ${line}): gluely ${found?.entry.cli || name} cannot run in a batch.`, found?.entry.person ? 'It needs a person in a terminal.' : 'Run it on its own.');
  }
  call = mergeInput(call, input, found?.entry, found?.words ?? 1);
  if (call.flags.key === undefined && batchFlags.key !== undefined) call.flags.key = `${batchFlags.key}:${n}`;
  if (call.flags.by === undefined && batchFlags.by !== undefined) call.flags.by = batchFlags.by;
  for (const flag of ['dry-run', 'args', 'pick', 'workspace', 'help', 'version']) delete call.flags[flag];
  call.flags.json = true;
  return { call, n, line, run: found ? found.entry.cli : call._.slice(0, 2).join(' '), entry: found?.entry };
}

async function runCalls(calls, stopAtFirst) {
  const results = [];
  for (const { call, n, run, entry } of calls) {
    let result;
    try {
      const out = await invoke({ _: [...call._], flags: { ...call.flags } });
      const exit = out.exit ?? 0;
      result = { n, run, ok: exit === 0, exit, data: out.data ?? null };
    } catch (error) {
      if (!(error instanceof GluelyError)) throw error;
      result = { n, run, ok: false, exit: exitFor(error.code), error: errorBody(error, entry) };
    }
    results.push(result);
    if (!result.ok && stopAtFirst) break;
  }
  return results;
}

async function batch(args) {
  const flags = args.flags;
  if (args._.length > 2) fail('usage', 'gluely batch takes one file, or - for stdin.', `Usage: ${usage(resolve('batch').entry)}`);
  for (const flag of Object.keys(flags)) if (!['json', 'by', 'key', 'dry-run', 'keep-going', 'workspace', 'pick'].includes(flag)) throw problem('unknown_flag', `gluely batch has no --${flag}.`, 'It takes: --keep-going --dry-run --key --by');
  requireWorkspace();
  const calls = readBatch(args._[1]).map((entry, i) => toCall(entry, i + 1, flags));
  const keepGoing = Boolean(flags['keep-going']);
  const total = calls.length;
  const finish = (results, written, extra = {}) => {
    const failed = results.filter((r) => !r.ok);
    // A failed batch answers in the same shape as any failed call, and keeps every result beside it.
    const error = failed.length ? { error: { code: 'batch_failed', message: `Command ${failed[0].n} of ${total} (${failed[0].run}) did not work: ${failed[0].error?.message || `it exited ${failed[0].exit}`}`, ...(extra.note ? { hint: extra.note } : {}), fix: failed[0].error?.fix || 'state', failed_at: failed[0].n } } : {};
    const data = { ok: !failed.length, ...error, written, total, ran: results.length, failed: failed.length, ...extra, results };
    return {
      data,
      exit: failed.length ? failed[0].exit || 1 : 0,
      render() {
        for (const r of results) console.log(`${r.ok ? mark.ok() : mark.bad()} ${String(r.n).padStart(2)}  ${r.run}${r.ok ? '' : color.dim(`  ${r.error ? r.error.message : `exit ${r.exit}`}`)}`);
        if (extra.note) console.log(`${failed.length ? mark.warn() : mark.next()} ${extra.note}`);
        if (extra.would_change) printChanges(extra.would_change);
      },
    };
  };
  if (flags['dry-run']) {
    const { result, would_change } = await onCopy(() => runCalls(calls, !keepGoing));
    return finish(result, false, { dry_run: true, would_change, note: 'Dry run. Nothing was written.' });
  }
  if (keepGoing) {
    const results = await runCalls(calls, false);
    return finish(results, results.some((r) => r.ok && !r.data?.duplicate), results.every((r) => r.ok) ? {} : { note: 'The commands that worked were written. The others were not.' });
  }
  // All or none: try every command on a copy first, and touch the workspace only if each one works.
  const { result: trial } = await onCopy(() => runCalls(calls, true));
  if (trial.some((r) => !r.ok)) return finish(trial, false, { note: `Nothing was written: command ${trial.at(-1).n} of ${total} did not work. Fix it and send the batch again, or pass --keep-going to write the ones that work.` });
  const results = await runCalls(calls, true);
  const added = results.some((r) => r.ok && !r.data?.duplicate);
  return finish(results, added, results.every((r) => r.ok) ? (added ? {} : { note: 'Every row was already there under these keys, so nothing was added.' }) : { note: 'A command that worked on the copy failed on the workspace. The ones before it were written.' });
}

// Logged text is data from outside. Drawn for a person, it must not be able to retitle the
// terminal or clear the screen, so everything but Gluely's own colours is taken out.
function calmly(draw) {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...more) => write(typeof chunk === 'string'
    ? chunk.replace(/\x1b\[(\d{1,2})m/g, '\u0000SGR$1\u0000').replace(/\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)?|\[[0-?]*[ -\/]*[@-~]|[@-Z\\-_])?/g, '').replace(/[\x01-\x08\x0b-\x1f\x7f]/g, '').replace(/\u0000SGR(\d{1,2})\u0000/g, '\x1b[$1m').replace(/\u0000/g, '')
    : chunk, ...more);
  try { return draw(); } finally { process.stdout.write = write; }
}

export async function main(argv) {
  const wantsJson = argv.includes('--json') || process.env.GLUELY_JSON === '1' || argv.some((a) => a === '--pick' || a.startsWith('--pick='));
  // Known before the line is parsed, so even a parse error can say how the command is called.
  const words = argv.filter((a) => !a.startsWith('-'));
  let entry = resolve(words[0], words.slice(1))?.entry || null;
  try {
    let args = parseArgs(argv.map((a) => (a === '-h' ? '--help' : a)));
    if (args.flags.args !== undefined && args._[0] !== 'batch') {
      const first = resolve(args._[0], args._.slice(1));
      args = mergeInput(args, readJsonInput(args.flags.args), first?.entry, first?.words ?? 1);
      delete args.flags.args;
    }
    if (wantsJson || args.flags.json === true || args.flags.json === 'true' || args.flags.pick !== undefined) args.flags.json = true;
    const json = Boolean(args.flags.json);
    const [name, ...rest] = args._;
    if (args.flags.version) { console.log(wantsJson ? JSON.stringify({ version: VERSION }) : VERSION); return 0; }
    const found = resolve(name, rest);
    entry = found?.entry || null;
    if (args.flags.help) return printHelp(name, rest, found, json);
    if (name === 'studio') {
      const ws = args.flags.workspace ? path.resolve(args.flags.workspace) : requireWorkspace();
      const { url } = await startStudio(ws, { port: args.flags.port ? Number(args.flags.port) : 4600 });
      console.log(`${mark.ok()} Studio for ${path.basename(ws)} at ${color.cyan(url)}`);
      console.log(color.dim('  It reads your files and changes nothing. Ctrl+C stops it.'));
      if (args.flags.open !== 'false' && process.platform === 'darwin') spawnOpen(url);
      await new Promise(() => {});
    }
    if (name === 'worker') {
      const ws = path.resolve(args.flags.workspace || process.env.GLUELY_WORKSPACE || findWorkspace() || 'workspace');
      const every = args.flags.every ? Number(args.flags.every) : 30;
      if (!Number.isFinite(every) || every < 5) fail('usage', '--every is in seconds, 5 or more.');
      await work(ws, { every, doPull: Boolean(args.flags.pull), once: Boolean(args.flags.once) });
      return 0;
    }
    if (name === 'mcp') { await serve(commands, { workspace: args.flags.workspace, version: VERSION, run: (call) => (call.flags['dry-run'] ? rehearse(call) : invoke(call)) }); return 0; }
    if (args.flags.workspace !== undefined) useWorkspace(args.flags.workspace);
    const out = name === 'batch' ? await batch(args) : args.flags['dry-run'] ? await rehearse(args) : await invoke(args);
    if (args.flags.json) console.log(JSON.stringify(args.flags.pick === undefined ? out.data : pick(out.data, args.flags.pick), null, 2));
    else calmly(() => out.render());
    return out.exit ?? 0;
  } catch (error) {
    if (error instanceof Cancelled) { say(); say(color.dim('Stopped. Your answers are saved, so run the same command to pick up here.')); return 130; }
    if (!(error instanceof GluelyError)) {
      // A bug in Gluely still answers in the shape an agent reads, and says a retry will not help.
      if (wantsJson) console.log(JSON.stringify({ ok: false, error: { code: 'internal', message: error.message, fix: 'none', hint: 'This is a bug in Gluely. Running it again will not help.' } }, null, 2));
      else console.error(`${mark.bad()} Gluely hit a bug: ${error.message}`);
      if (process.env.GLUELY_DEBUG) console.error(error.stack);
      return 70;
    }
    if (wantsJson) console.log(JSON.stringify({ ok: false, error: errorBody(error, entry) }, null, 2));
    else {
      console.error(`${mark.bad()} ${error.message}`);
      if (error.hint) console.error(`${mark.next()} ${error.hint}`);
    }
    return exitFor(error.code);
  }
}
