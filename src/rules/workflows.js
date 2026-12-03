// What the shape of a workflow gives away, before it ever runs.
// basis 'fact' means the export says so outright. 'heuristic' means Gluely is inferring,
// and your verdicts decide whether the rule keeps its voice.
import { ACTS, CHECKS, graph, isActive, LANDS, liveSteps } from '../model.js';

const at = (wf, step) => ({ workflow: wf.key, name: wf.name, ...(step ? { step: step.name } : {}) });
const each = (stack, fn, { inactive = false } = {}) =>
  Object.values(stack.workflows).filter((wf) => inactive || isActive(wf)).flatMap((wf) => fn(wf, graph(wf)));
const n8n = (wf, ops) => (wf.tool === 'n8n' ? { patch: { workflow: wf.key, ops } } : {});
const JOBS = { 'email-find': 'find an email', 'email-verify': 'verify an email', person: 'look up a person or company', company: 'look up a company', scrape: 'scrape a page', search: 'search the web' };
const isCheck = (s) => s.kind === 'filter' || s.kind === 'branch';

export const WORKFLOW_RULES = [
  {
    id: 'ai-send-unapproved', title: 'A model writes it and nobody reads it before it sends', severity: 'high', basis: 'fact',
    why: 'A message a prospect reads should pass a person once. One bad prompt otherwise reaches the whole list.',
    check: (stack) => each(stack, (wf, g) => liveSteps(wf).filter((s) => s.kind === 'send').flatMap((send) => {
      const writer = g.upstream(send.name).find((s) => s.kind === 'ai' && !g.between(s.name, send.name, (x) => x.kind === 'approve'));
      if (!writer) return [];
      return [{
        target: at(wf, send),
        evidence: `"${writer.name}" writes it and "${send.name}" sends it, with no person in between.`,
        fix: { text: `Put an approval between "${writer.name}" and "${send.name}": a step that waits for a person, or save a draft instead of sending.` },
      }];
    })),
  },
  {
    id: 'send-without-suppression', title: 'Nothing checks who must not be contacted', severity: 'high', basis: 'heuristic',
    why: 'Opt-outs, bounces and customers have to be dropped somewhere before a send. If no step does it, nothing does.',
    check: (stack) => each(stack, (wf, g) => liveSteps(wf).filter((s) => s.kind === 'send' && !g.upstream(s.name).some((u) => u.guards)).map((send) => ({
      target: at(wf, send),
      evidence: `No step before "${send.name}" looks at an opt-out, bounce or customer list.`,
      fix: { text: `Add a step before "${send.name}" that drops anyone who opted out, bounced or is already a customer. If ${send.tool} keeps that list itself and you rely on it, dismiss this and say so.` },
    }))),
  },
  {
    id: 'errors-swallowed', title: 'A failure here looks like a clean run', severity: 'high', basis: 'fact',
    why: 'A step set to continue on error turns an expired key or a full quota into empty rows and a green tick.',
    check: (stack) => each(stack, (wf) => liveSteps(wf).filter((s) => ACTS.includes(s.kind)).flatMap((step) => {
      const dangling = step.on_error === 'error_output' && !wf.edges.some((e) => e.from === step.name && e.error);
      if (step.on_error !== 'continue' && !dangling) return [];
      return [{
        target: at(wf, step),
        severity: ['send', 'crm_write', 'store_write'].includes(step.kind) ? 'high' : 'medium',
        evidence: dangling
          ? `"${step.name}" sends its errors to an output nothing is connected to.`
          : `"${step.name}" is set to continue when it fails, so the run carries on with nothing and reports success.`,
        fix: { text: `Let "${step.name}" stop the run on error, or send its errors to a step that tells a person.`, ...n8n(wf, [{ node: step.name, set: { onError: 'stopWorkflow' }, remove: ['continueOnFail'] }]) },
      }];
    })),
  },
  {
    id: 'no-failure-alert', title: 'When this fails, nobody is told', severity: 'medium', basis: 'fact',
    why: 'A workflow with no error handler fails into a log nobody opens.',
    check: (stack) => each(stack, (wf, g) => {
      if (wf.error_workflow || !liveSteps(wf).some((s) => ACTS.includes(s.kind))) return [];
      const told = wf.edges.some((e) => e.error && [g.step(e.to), ...g.downstream(e.to)].some((s) => s && !s.disabled && s.kind === 'notify'));
      if (told) return [];
      return [{
        target: at(wf),
        evidence: `"${wf.name}" has no error handler and no step that reports a failure.`,
        fix: { text: wf.tool === 'n8n' ? 'Set an error workflow that messages a person: workflow Settings, then Error workflow.' : 'Add a failure path that messages a person.' },
      }];
    }),
  },
  {
    id: 'secret-in-workflow', title: 'A key is typed straight into a step', severity: 'high', basis: 'fact',
    why: 'Anyone who can open or export the workflow can read the key, and every export carries a copy.',
    check: (stack) => each(stack, (wf) => wf.steps.filter((s) => s.secrets?.length).map((step) => ({
      target: at(wf, step),
      evidence: `"${step.name}" holds ${step.secrets.length === 1 ? 'a key' : `${step.secrets.length} keys`} in plain text (${step.secrets.map((s) => `${s.where}: ${s.hint}`).join('; ')}).`,
      fix: { text: 'Move it into a stored credential, then rotate the key: it has already left the tool in at least one export.' },
    })), { inactive: true }),
  },
  {
    id: 'step-switched-off', title: 'A step in the path is switched off', severity: 'high', basis: 'fact',
    why: 'A disabled step passes every row straight through. If it was a check, the check is silently off.',
    check: (stack) => each(stack, (wf, g) => wf.steps.filter((s) => s.disabled && g.connected(s.name)).flatMap((step) => {
      const check = CHECKS.includes(step.kind) || step.guards;
      if (!check && !ACTS.includes(step.kind)) return [];
      return [{
        target: at(wf, step),
        severity: check ? 'high' : 'medium',
        evidence: check
          ? `"${step.name}" is a check and it is disabled, so every row passes it.`
          : `"${step.name}" is disabled, so the steps after it run without what it was meant to do.`,
        fix: { text: `Switch "${step.name}" back on, or delete it so the workflow says what it really does.`, ...n8n(wf, [{ node: step.name, remove: ['disabled'] }]) },
      }];
    })),
  },
  {
    id: 'enrichment-unused', title: 'Data is paid for and goes nowhere', severity: 'medium', basis: 'heuristic',
    why: 'A lookup whose result never reaches a send, a CRM, a store or a person is spend with no outcome.',
    check: (stack) => each(stack, (wf, g) => liveSteps(wf).filter((s) => s.kind === 'enrich').flatMap((step) => {
      const after = g.downstream(step.name);
      // An unknown step might keep the data, so only a path of known dead ends counts.
      if (after.some((s) => LANDS.includes(s.kind) || s.kind === 'http' || s.kind === 'other')) return [];
      return [{
        target: at(wf, step),
        evidence: after.length
          ? `What "${step.name}" finds passes through ${after.length} more ${after.length === 1 ? 'step' : 'steps'} and is never saved, sent or shown to anyone.`
          : `"${step.name}" is the last step, so what it finds is dropped.`,
        fix: { text: `Save the result somewhere, or remove "${step.name}".` },
      }];
    })),
  },
  {
    id: 'lookups-before-filter', title: 'Every row is enriched before any is dropped', severity: 'low', basis: 'heuristic',
    why: 'A filter that needs no enriched data is cheaper first. Each lookup before it is paid for rows you then discard.',
    check: (stack) => each(stack, (wf, g) => {
      const first = liveSteps(wf).filter(isCheck).find((f) => {
        const before = g.upstream(f.name);
        return before.filter((s) => s.kind === 'enrich').length >= 2 && !before.some(isCheck);
      });
      if (!first) return [];
      const lookups = g.upstream(first.name).filter((s) => s.kind === 'enrich').map((s) => `"${s.name}"`);
      return [{
        target: at(wf, first),
        key: '', // one per workflow, so moving the filter does not make it a new finding
        evidence: `${lookups.join(' and ')} run for every row before "${first.name}" drops any.`,
        fix: { text: `If "${first.name}" can decide without the enriched data, move it before the lookups. If it needs that data, dismiss this.` },
      }];
    }),
  },
  {
    id: 'duplicate-lookup', title: 'Two tools do the same lookup for every row', severity: 'medium', basis: 'heuristic',
    why: 'A second lookup that runs even when the first one found it doubles the bill for the same answer.',
    check: (stack) => each(stack, (wf, g) => liveSteps(wf).filter((s) => s.kind === 'enrich' && s.job).flatMap((second) => {
      const first = g.upstream(second.name).find((s) => s.kind === 'enrich' && s.job === second.job && !g.between(s.name, second.name, isCheck));
      if (!first) return [];
      return [{
        target: at(wf, second),
        evidence: `"${first.name}" and "${second.name}" both ${JOBS[second.job] || second.job}, and "${second.name}" runs even when "${first.name}" already found it.`,
        fix: { text: `Put a check between them so "${second.name}" only runs when "${first.name}" came back empty.` },
      }];
    })),
  },
  {
    id: 'webhook-open', title: 'Anyone with the URL can feed this workflow', severity: 'medium', basis: 'fact',
    why: 'An open webhook lets a stranger push rows into your enrichment, your CRM or your sends.',
    check: (stack) => each(stack, (wf) => {
      const open = liveSteps(wf).find((s) => s.kind === 'trigger' && s.trigger === 'webhook' && s.webhook_auth === 'none');
      const does = [...new Set(liveSteps(wf).map((s) => s.kind))].filter((k) => ['send', 'crm_write', 'store_write', 'enrich', 'ai'].includes(k));
      if (!open || !does.length) return [];
      const WORDS = { send: 'sends', crm_write: 'writes to the CRM', store_write: 'writes to a store', enrich: 'spends on lookups', ai: 'calls a model' };
      return [{
        target: at(wf, open),
        evidence: `"${open.name}" accepts requests with no authentication, and the workflow then ${does.map((k) => WORDS[k]).join(', ')}.`,
        fix: { text: `Require a header secret on "${open.name}", or check one in the first step.` },
      }];
    }),
  },
];
