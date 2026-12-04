// Feature: agentbus-mission-control, Property 35: Migration preserves records and is deterministic
// **Validates: Requirements 28.2, 28.3, 28.4, 28.8**
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { migrateStore } from './migrate.js';
import { defaultPhaseFor, TASK_PHASES } from '../domain/phase.js';
import { TASK_STATUSES, PRIORITIES, AGENT_STATUSES } from '../domain/validate.js';

const NUM_RUNS = 100;

// ---------- Generators ----------

const shortKey = fc.stringMatching(/^[a-z0-9]{1,6}$/);
const shortText = fc.string({ maxLength: 12 });
const isoTime = fc
  .integer({ min: 0, max: 4102444800000 })
  .map((ms) => new Date(ms).toISOString());

/** Picks one id from `ids`, or null. With no ids to pick from, always null. */
const refArb = (ids) =>
  ids.length === 0 ? fc.constant(null) : fc.option(fc.constantFrom(...ids), { nil: null });

/** Gives each generated record a unique `<prefix>-<n>` id, numbered from 1. */
const withIds = (prefix) => (records) =>
  records.map((record, i) => ({ id: `${prefix}-${i + 1}`, ...record }));

const agentArb = (id) =>
  fc.record({
    id: fc.constant(id),
    name: shortText,
    role: shortText,
    tags: fc.array(shortText, { maxLength: 3 }),
    status: fc.constantFrom(...AGENT_STATUSES),
  });

const taskArb = (id, agentIds) =>
  fc.record({
    id: fc.constant(id),
    title: shortText,
    description: fc.string({ maxLength: 20 }),
    assigneeId: refArb(agentIds),
    priority: fc.constantFrom(...PRIORITIES),
    status: fc.constantFrom(...TASK_STATUSES),
    reviewerId: refArb(agentIds),
    createdAt: isoTime,
    consecutiveRejections: fc.integer({ min: 0, max: 5 }),
    needsAttention: fc.boolean(),
  });

/** Handoffs, verdicts and notes must reference an existing Task. */
const handoffsArb = (taskIds, agentIds) =>
  fc
    .array(
      fc.record({
        taskId: fc.constantFrom(...taskIds),
        fromAgentId: refArb(agentIds),
        toAgentId: refArb(agentIds),
        note: shortText,
        at: isoTime,
        seq: fc.integer({ min: 0, max: 100000 }),
      }),
      { maxLength: 5 },
    )
    .map(withIds('handoff'));

const verdictsArb = (taskIds, agentIds) =>
  fc
    .array(
      fc.record({
        taskId: fc.constantFrom(...taskIds),
        verdict: fc.constantFrom('Approved', 'Rejected'),
        comment: shortText,
        reviewerId: refArb(agentIds),
        at: isoTime,
        seq: fc.integer({ min: 0, max: 100000 }),
      }),
      { maxLength: 5 },
    )
    .map(withIds('verdict'));

const notesArb = (taskIds, agentIds) =>
  fc
    .array(
      fc.record({
        taskId: fc.constantFrom(...taskIds),
        text: shortText,
        authorAgentId: refArb(agentIds),
        at: isoTime,
        seq: fc.integer({ min: 0, max: 100000 }),
      }),
      { maxLength: 5 },
    )
    .map(withIds('note'));

/** Events may reference no Task or Agent, so their ids are nullable. */
const eventsArb = (taskIds, agentIds) =>
  fc
    .array(
      fc.record({
        seq: fc.integer({ min: 0, max: 100000 }),
        at: isoTime,
        type: fc.constantFrom('task_created', 'status_changed', 'phase_changed'),
        taskId: refArb(taskIds),
        taskTitle: shortText,
        agentId: refArb(agentIds),
        summary: fc.string({ maxLength: 20 }),
      }),
      { maxLength: 6 },
    )
    .map(withIds('event'));

/** A valid Schema_Version 1 document with agents, tasks in any status, and linked records. */
const v1DocArb = fc
  .record({
    agentKeys: fc.uniqueArray(shortKey, { maxLength: 4 }),
    taskKeys: fc.uniqueArray(shortKey, { maxLength: 8 }),
    seq: fc.integer({ min: 0, max: 1000000 }),
    simulatorEnabled: fc.boolean(),
  })
  .chain(({ agentKeys, taskKeys, seq, simulatorEnabled }) => {
    const agentIds = agentKeys.map((k) => `agent-${k}`);
    const taskIds = taskKeys.map((k) => `task-${k}`);
    // Records that need a Task are only built when at least one Task exists.
    const linked = (build) => (taskIds.length === 0 ? fc.constant([]) : build());
    return fc
      .tuple(
        fc.tuple(...agentIds.map((id) => agentArb(id))),
        fc.tuple(...taskIds.map((id) => taskArb(id, agentIds))),
        linked(() => handoffsArb(taskIds, agentIds)),
        linked(() => verdictsArb(taskIds, agentIds)),
        linked(() => notesArb(taskIds, agentIds)),
        eventsArb(taskIds, agentIds),
      )
      .map(([agents, tasks, handoffs, verdicts, notes, events]) => ({
        version: 1,
        seq,
        settings: { simulatorEnabled },
        agents,
        tasks,
        handoffs,
        verdicts,
        notes,
        events,
      }));
  });

/** A valid Schema_Version 2 document, with a random Task_Phase and worktree on each Task. */
const v2DocArb = v1DocArb.chain((v1) =>
  fc
    .tuple(
      ...v1.tasks.map(() =>
        fc.record({
          phase: fc.constantFrom(...TASK_PHASES),
          worktree: fc.option(
            fc.record({
              path: fc.string({ minLength: 1, maxLength: 12 }),
              branch: fc.string({ minLength: 1, maxLength: 12 }),
            }),
            { nil: null },
          ),
        }),
      ),
    )
    .map((extras) => ({
      ...v1,
      version: 2,
      tasks: v1.tasks.map((task, i) => ({ ...task, ...extras[i] })),
      handoffs: v1.handoffs.map((h) => ({ ...h, context: null })),
      dependencies: [],
      recoveries: [],
    })),
);

// ---------- Properties ----------

describe('Property 35: Migration preserves records and is deterministic', () => {
  // Feature: agentbus-mission-control, Property 35: Migration preserves records and is deterministic
  // **Validates: Requirements 28.2, 28.8**
  it('keeps every original record with identical fields, apart from the added fields', () => {
    fc.assert(
      fc.property(v1DocArb, (v1) => {
        const input = structuredClone(v1);
        const { doc, migrated } = migrateStore(input);

        expect(migrated).toBe(true);
        expect(doc.version).toBe(2);

        // Sequence number, settings and top-level collections keep their values.
        // `input` is a structuredClone, so its objects are plain and comparable with toStrictEqual.
        expect(doc.seq).toBe(input.seq);
        expect(doc.settings).toStrictEqual(input.settings);
        expect(doc.agents).toStrictEqual(input.agents);
        expect(doc.verdicts).toStrictEqual(input.verdicts);
        expect(doc.notes).toStrictEqual(input.notes);
        expect(doc.events).toStrictEqual(input.events);

        // Tasks and Handoffs match the originals once the added fields are removed.
        expect(
          doc.tasks.map(({ phase, worktree, ...task }) => {
            expect(phase).toBeDefined();
            expect(worktree).toBeNull();
            return task;
          }),
        ).toStrictEqual(input.tasks);
        expect(
          doc.handoffs.map(({ context, ...handoff }) => {
            expect(context).toBeNull();
            return handoff;
          }),
        ).toStrictEqual(input.handoffs);

        // The new collections exist and are empty.
        expect(doc.dependencies).toStrictEqual([]);
        expect(doc.recoveries).toStrictEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: agentbus-mission-control, Property 35: Migration preserves records and is deterministic
  // **Validates: Requirements 28.3**
  it('gives byte-identical JSON for repeated migrations and does not mutate its input', () => {
    fc.assert(
      fc.property(v1DocArb, (v1) => {
        const before = JSON.stringify(v1);

        const first = JSON.stringify(migrateStore(structuredClone(v1)).doc);
        const second = JSON.stringify(migrateStore(structuredClone(v1)).doc);
        const direct = JSON.stringify(migrateStore(v1).doc);

        expect(second).toBe(first);
        expect(direct).toBe(first);
        expect(JSON.stringify(v1)).toBe(before);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: agentbus-mission-control, Property 35: Migration preserves records and is deterministic
  // **Validates: Requirements 28.2**
  it('sets each Task phase from its status, worktree to null, and each Handoff context to null', () => {
    fc.assert(
      fc.property(v1DocArb, (v1) => {
        const { doc } = migrateStore(structuredClone(v1));

        for (const task of doc.tasks) {
          expect(task.phase).toBe(defaultPhaseFor(task.status));
          expect(task.worktree).toBeNull();
        }
        for (const handoff of doc.handoffs) {
          expect(handoff.context).toBeNull();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: agentbus-mission-control, Property 35: Migration preserves records and is deterministic
  // **Validates: Requirements 28.4**
  it('returns a Schema_Version 2 document unchanged with migrated set to false', () => {
    fc.assert(
      fc.property(v2DocArb, (v2) => {
        const before = JSON.stringify(v2);

        const result = migrateStore(v2);

        expect(result.migrated).toBe(false);
        expect(result.doc).toBe(v2);
        expect(JSON.stringify(result.doc)).toBe(before);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
