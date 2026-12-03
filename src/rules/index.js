import { DATA_RULES } from './data.js';
import { HISTORY_RULES } from './history.js';
import { WORKFLOW_RULES } from './workflows.js';

// A rule is a pure function over the stack. It gets no network, no clock but the one it
// is handed, and no memory. That is what lets every finding be reproduced and tested.
export const RULES = [...WORKFLOW_RULES, ...HISTORY_RULES, ...DATA_RULES];
