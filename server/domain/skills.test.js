import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { scanSkills } from './skills.js';

/**
 * Deterministic tests for the read-only Skill scan (Req 25.1 to 25.4).
 * Every fixture lives in a temporary directory that the test removes itself.
 * No timers, network access or random values are used.
 */

const FIXED_TIME = new Date('2020-01-01T00:00:00Z');
const createdRoots = [];

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-scan-'));
  createdRoots.push(root);
  return root;
}

function skillsDir(root) {
  return path.join(root, '.kiro', 'skills');
}

function skillBody({
  name,
  description = 'Describes the skill.',
  kind = 'coordinate',
  statuses = 'Queued, In Progress',
  phases = 'Planned, Executing',
  activity = 'status_changed, progress_note',
  reviewGate = 'Reviewer other than the assignee.',
} = {}) {
  return [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    `kind: ${kind}`,
    `statuses: ${statuses}`,
    `phases: ${phases}`,
    `activity: ${activity}`,
    `review_gate: ${reviewGate}`,
    '---',
    '',
    `# ${name}`,
    '',
  ].join('\n');
}

function writeSkill(root, folder, body, fileName = 'SKILL.md') {
  const dir = path.join(skillsDir(root), folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileName), body, 'utf8');
  return dir;
}

/** Walk a tree and return every entry keyed by its relative path. */
function walkTree(dir) {
  const entries = [];
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      entries.push({ full, rel: path.relative(dir, full).split(path.sep).join('/'), isDir: entry.isDirectory() });
      if (entry.isDirectory()) visit(full);
    }
  };
  visit(dir);
  return entries;
}

/** Give every entry under `dir` the same fixed mtime, so any later write is visible. */
function pinTimes(dir) {
  fs.utimesSync(dir, FIXED_TIME, FIXED_TIME);
  for (const entry of walkTree(dir)) {
    fs.utimesSync(entry.full, FIXED_TIME, FIXED_TIME);
  }
}

/** Record every entry's kind, mtime and exact bytes so a later comparison detects any change. */
function snapshotTree(dir) {
  const snapshot = {};
  for (const entry of walkTree(dir)) {
    const stat = fs.statSync(entry.full);
    snapshot[entry.rel] = {
      isDir: entry.isDir,
      mtimeMs: stat.mtimeMs,
      bytes: entry.isDir ? null : fs.readFileSync(entry.full).toString('base64'),
    };
  }
  return snapshot;
}

afterEach(() => {
  for (const root of createdRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('scanSkills', () => {
  it('reports a well-formed Skill as valid and splits its list fields', () => {
    const root = makeRoot();
    writeSkill(
      root,
      'alpha',
      skillBody({
        name: 'alpha',
        description: 'First playbook.',
        kind: 'playbook',
        statuses: 'Queued, In Progress, In Review',
        phases: 'Planned, Executing',
        activity: 'status_changed, progress_note',
        reviewGate: 'A reviewer other than the assignee.',
      }),
    );

    const result = scanSkills(root);

    expect(result.available).toBe(true);
    expect(result.skills).toHaveLength(1);
    expect(result.skills[0]).toMatchObject({
      name: 'alpha',
      description: 'First playbook.',
      kind: 'playbook',
      statuses: ['Queued', 'In Progress', 'In Review'],
      phases: ['Planned', 'Executing'],
      activity: ['status_changed', 'progress_note'],
      reviewGate: 'A reviewer other than the assignee.',
      path: '.kiro/skills/alpha/SKILL.md',
      valid: true,
      reason: null,
    });
  });

  it('marks a Skill without frontmatter as invalid with missing_frontmatter', () => {
    const root = makeRoot();
    writeSkill(root, 'beta', '# Beta\n\nNo frontmatter here.\n');

    const [skill] = scanSkills(root).skills;

    expect(skill).toMatchObject({ name: 'beta', valid: false, reason: 'missing_frontmatter' });
  });

  it('treats an unclosed frontmatter fence as missing_frontmatter', () => {
    const root = makeRoot();
    writeSkill(root, 'beta', '---\nname: beta\nkind: coordinate\n\n# Beta\n');

    const [skill] = scanSkills(root).skills;

    expect(skill).toMatchObject({ name: 'beta', valid: false, reason: 'missing_frontmatter' });
  });

  it('marks a name that differs from the folder as name_mismatch and still lists other Skills', () => {
    const root = makeRoot();
    writeSkill(root, 'gamma', skillBody({ name: 'delta' }));
    writeSkill(root, 'alpha', skillBody({ name: 'alpha' }));

    const result = scanSkills(root);

    expect(result.skills.map((skill) => [skill.name, skill.valid, skill.reason])).toEqual([
      ['alpha', true, null],
      ['gamma', false, 'name_mismatch'],
    ]);
  });

  it('marks an empty name as missing_name', () => {
    const root = makeRoot();
    writeSkill(root, 'epsilon', skillBody({ name: '' }));

    const [skill] = scanSkills(root).skills;

    expect(skill).toMatchObject({ name: 'epsilon', valid: false, reason: 'missing_name' });
  });

  it('parses a file with CRLF line endings and a UTF-8 byte order mark', () => {
    const root = makeRoot();
    const body =
      '\uFEFF---\r\n' +
      'name: zeta\r\n' +
      'description: Windows line endings.\r\n' +
      'kind: swarm\r\n' +
      'statuses: Queued, Done\r\n' +
      'phases: Planned\r\n' +
      'activity: status_changed\r\n' +
      'review_gate: Gate text.\r\n' +
      '---\r\n' +
      '\r\n' +
      '# Zeta\r\n';
    writeSkill(root, 'zeta', body);

    const [skill] = scanSkills(root).skills;

    expect(skill).toMatchObject({
      name: 'zeta',
      description: 'Windows line endings.',
      kind: 'swarm',
      statuses: ['Queued', 'Done'],
      phases: ['Planned'],
      activity: ['status_changed'],
      reviewGate: 'Gate text.',
      valid: true,
      reason: null,
    });
  });

  it('ignores directories without SKILL.md and loose files directly under .kiro/skills', () => {
    const root = makeRoot();
    writeSkill(root, 'alpha', skillBody({ name: 'alpha' }));
    fs.mkdirSync(path.join(skillsDir(root), 'notes-only'), { recursive: true });
    fs.writeFileSync(path.join(skillsDir(root), 'notes-only', 'README.md'), '# Not a skill\n');
    fs.writeFileSync(path.join(skillsDir(root), 'SKILL.md'), skillBody({ name: 'loose' }));
    fs.writeFileSync(path.join(skillsDir(root), 'loose-notes.md'), '# Loose file\n');

    const result = scanSkills(root);

    expect(result.available).toBe(true);
    expect(result.skills.map((skill) => skill.name)).toEqual(['alpha']);
  });

  it('returns an empty inventory with available false when .kiro/skills is missing', () => {
    const root = makeRoot();

    expect(scanSkills(root)).toEqual({ available: false, skills: [] });
  });

  it('sorts the returned Skills by name', () => {
    const root = makeRoot();
    writeSkill(root, 'zeta', skillBody({ name: 'zeta' }));
    writeSkill(root, 'alpha', skillBody({ name: 'alpha' }));
    writeSkill(root, 'mid', skillBody({ name: 'mid' }));

    const names = scanSkills(root).skills.map((skill) => skill.name);

    expect(names).toEqual(['alpha', 'mid', 'zeta']);
  });

  it('writes nothing: file bytes, mtimes and the set of entries are unchanged after the scan', () => {
    const root = makeRoot();
    writeSkill(root, 'alpha', skillBody({ name: 'alpha' }));
    writeSkill(root, 'gamma', skillBody({ name: 'delta' }));
    writeSkill(root, 'beta', '# No frontmatter\n');
    fs.writeFileSync(path.join(skillsDir(root), 'loose-notes.md'), '# Loose file\n');
    pinTimes(path.join(root, '.kiro'));

    const before = snapshotTree(path.join(root, '.kiro'));
    const result = scanSkills(root);
    const after = snapshotTree(path.join(root, '.kiro'));

    expect(result.skills).toHaveLength(3);
    expect(after).toEqual(before);
  });

  it('reports every bundled Skill as valid when the project Skill files are present', () => {
    const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

    const result = scanSkills(projectRoot);

    expect(typeof result.available).toBe('boolean');
    if (result.available) {
      const invalid = result.skills
        .filter((skill) => skill.valid !== true)
        .map((skill) => ({ name: skill.name, reason: skill.reason }));
      expect(invalid).toEqual([]);
    }
  });
});
