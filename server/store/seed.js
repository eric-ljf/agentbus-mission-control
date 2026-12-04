/** Demo_Agents and the empty initial state. */

export const DEMO_AGENTS = [
  { id: 'rumi', name: 'Rumi', role: 'Coordinator', tags: ['coordinator', 'final reviewer'], status: 'online' },
  { id: 'hermes', name: 'Hermes', role: 'Verifier', tags: ['verifier'], status: 'online' },
  { id: 'antigravity', name: 'Antigravity', role: 'Builder', tags: ['builder', 'researcher'], status: 'busy' },
  { id: 'lin', name: 'Lin', role: 'Scout', tags: ['scout'], status: 'offline' },
];

/** Fresh copies of the Demo_Agents. */
export function seedAgents() {
  return DEMO_AGENTS.map((a) => ({ ...a, tags: [...a.tags] }));
}

/** New seeded state: four Demo_Agents, zero tasks, simulator off, Schema_Version 2. */
export function createSeedState() {
  return {
    version: 2,
    seq: 0,
    settings: { simulatorEnabled: false },
    agents: seedAgents(),
    tasks: [],
    handoffs: [],
    verdicts: [],
    notes: [],
    events: [],
    dependencies: [],
    recoveries: [],
  };
}
