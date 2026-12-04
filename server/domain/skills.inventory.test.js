// Read-only checks on the project Skill files under .kiro/skills (Requirements 25.1 to 25.4,
// 26.1 to 26.4, 27.1 to 27.4, 29.6). Nothing here writes, renames or deletes a file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TIMELINE_TYPES } from './activity.js';
import { TASK_PHASES } from './phase.js';
import { scanSkills } from './skills.js';
import { TASK_STATUSES } from './validate.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..', '..');

const EXPECTED_KINDS = Object.freeze({
  'coordinate-agents': 'coordinate',
  'coordinate-task': 'coordinate',
  'coordinate-review': 'coordinate',
  'coordinate-recover': 'coordinate',
  'coordinate-setup': 'coordinate',
  'swarm-planner': 'swarm',
  'parallel-task': 'swarm',
  'dispatching-parallel-agents': 'playbook',
  'subagent-driven-development': 'playbook',
  'using-git-worktrees': 'playbook',
  'executing-plans': 'playbook',
  'verification-before-completion': 'playbook',
});
const EXPECTED_NAMES = Object.keys(EXPECTED_KINDS).sort();

const SECTION_HEADINGS = Object.freeze([
  '## Inputs',
  '## Outputs',
  '## Stop conditions',
  '## Verification steps',
  '## Instructions',
]);

const PERMISSION_TERMS = Object.freeze([
  'dangerously-skip-permissions',
  'skip-permissions',
  'auto-approve',
  'automatic approval',
  'approve automatically',
  'bypass',
  '--yes',
]);

const DESTRUCTIVE_TERMS = Object.freeze([
  'rm -rf',
  'git reset --hard',
  'git push --force',
  'git clean',
  'delete ',
]);

const NEGATION = /\b(never|not|do not|don't|must not|refuse|cannot|no|without)\b/i;

const inventory = scanSkills(projectRoot);

function skillFilePath(name) {
  return path.join(projectRoot, '.kiro', 'skills', name, 'SKILL.md');
}

function readLines(name) {
  return fs.readFileSync(skillFilePath(name), 'utf8').split(/\r?\n/);
}

/** Every line of every skill file that contains a term without a negation word on that line. */
function findUnnegatedTerms(terms) {
  const violations = [];
  for (const name of EXPECTED_NAMES) {
    readLines(name).forEach((line, index) => {
      const lower = line.toLowerCase();
      const term = terms.find((t) => lower.includes(t));
      if (term !== undefined && !NEGATION.test(line)) {
        violations.push(
          `.kiro/skills/${name}/SKILL.md:${index + 1} contains "${term}" without a negation: ${line.trim()}`,
        );
      }
    });
  }
  return violations;
}

describe('Skill inventory (scanSkills on the project .kiro/skills folder)', () => {
  it('reports the inventory as available with exactly the 12 expected Skill names, sorted', () => {
    expect(inventory.available).toBe(true);
    expect(inventory.skills.map((s) => s.name)).toEqual(EXPECTED_NAMES);
  });

  it('marks every Skill valid with a null reason', () => {
    const problems = inventory.skills
      .filter((s) => s.valid !== true || s.reason !== null)
      .map((s) => `${s.name}: valid=${s.valid} reason=${s.reason}`);
    expect(problems).toEqual([]);
  });

  it.each(EXPECTED_NAMES)('%s has its expected kind', (name) => {
    const skill = inventory.skills.find((s) => s.name === name);
    expect(skill).toBeDefined();
    expect(skill.kind).toBe(EXPECTED_KINDS[name]);
  });

  it('maps every Skill only to known Task_Statuses, Task_Phases and Activity_Event types', () => {
    const problems = [];
    for (const skill of inventory.skills) {
      if (skill.statuses.length === 0) problems.push(`${skill.name}: no statuses`);
      if (skill.phases.length === 0) problems.push(`${skill.name}: no phases`);
      if (skill.activity.length === 0) problems.push(`${skill.name}: no activity types`);
      for (const s of skill.statuses) {
        if (!TASK_STATUSES.includes(s)) problems.push(`${skill.name}: unknown status "${s}"`);
      }
      for (const p of skill.phases) {
        if (!TASK_PHASES.includes(p)) problems.push(`${skill.name}: unknown phase "${p}"`);
      }
      for (const a of skill.activity) {
        if (!TIMELINE_TYPES.includes(a)) problems.push(`${skill.name}: unknown activity "${a}"`);
      }
    }
    expect(problems).toEqual([]);
  });

  it.each(EXPECTED_NAMES)('%s body contains the five required section headings', (name) => {
    const headings = readLines(name).map((line) => line.trim());
    const missing = SECTION_HEADINGS.filter((heading) => !headings.includes(heading));
    expect(missing).toEqual([]);
  });

  it('contains no permission-bypass or automatic-approval instruction without a negation', () => {
    expect(findUnnegatedTerms(PERMISSION_TERMS)).toEqual([]);
  });

  it('contains no file deletion or destructive Git instruction without a negation', () => {
    expect(findUnnegatedTerms(DESTRUCTIVE_TERMS)).toEqual([]);
  });
});
