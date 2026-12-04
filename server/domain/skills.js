import fs from 'node:fs';
import path from 'node:path';

/**
 * Read-only Skill inventory (Req 25, design D15).
 *
 * Lists `<rootDir>/.kiro/skills/<name>/SKILL.md` (one directory level only) and
 * parses the `key: value` frontmatter block at the top of each file. Nothing is
 * written, renamed, deleted or re-timed.
 */

const SKILLS_SEGMENTS = ['.kiro', 'skills'];
const SKILL_FILE = 'SKILL.md';
const FENCE = '---';
const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/;

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function unquote(value) {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' || first === "'") && first === last) {
      return value.slice(1, -1);
    }
  }
  return value;
}

function splitList(value) {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Parse the frontmatter block at the top of a file.
 * Returns a map of key to string value, or null when the block is missing or
 * never closes. Lines that are not `key: value` (comments, blanks) are skipped.
 * The first occurrence of a key wins.
 */
function parseFrontmatter(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0].trim() !== FENCE) return null;

  const fields = Object.create(null);
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === FENCE) return fields;
    const match = KEY_LINE.exec(line);
    if (!match) continue;
    const key = match[1];
    if (!(key in fields)) {
      fields[key] = unquote(match[2].trim());
    }
  }
  return null;
}

function describeSkill(rootDir, name, file) {
  const relPath = path.relative(rootDir, file).split(path.sep).join('/');
  const base = {
    name,
    description: '',
    kind: '',
    statuses: [],
    phases: [],
    activity: [],
    reviewGate: '',
    path: relPath,
    valid: false,
    reason: null,
  };

  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { ...base, reason: 'unreadable' };
  }

  const fields = parseFrontmatter(text);
  if (fields === null) {
    return { ...base, reason: 'missing_frontmatter' };
  }

  const mapped = {
    ...base,
    description: (fields.description ?? '').trim(),
    kind: (fields.kind ?? '').trim(),
    statuses: splitList(fields.statuses ?? ''),
    phases: splitList(fields.phases ?? ''),
    activity: splitList(fields.activity ?? ''),
    reviewGate: (fields.review_gate ?? '').trim(),
  };

  const declaredName = (fields.name ?? '').trim();
  if (declaredName === '') {
    return { ...mapped, reason: 'missing_name' };
  }
  if (declaredName !== name) {
    return { ...mapped, reason: 'name_mismatch' };
  }
  return { ...mapped, valid: true, reason: null };
}

/**
 * Scan `rootDir/.kiro/skills` and describe every `<name>/SKILL.md` found.
 * Returns `{ available: false, skills: [] }` when the skills directory is missing.
 * Otherwise returns `{ available: true, skills }` sorted by name.
 */
export function scanSkills(rootDir) {
  const skillsRoot = path.join(rootDir, ...SKILLS_SEGMENTS);
  if (!isDirectory(skillsRoot)) {
    return { available: false, skills: [] };
  }

  const skills = [];
  for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
    const skillDir = path.join(skillsRoot, entry.name);
    if (!isDirectory(skillDir)) continue;
    const file = path.join(skillDir, SKILL_FILE);
    if (!isFile(file)) continue;
    skills.push(describeSkill(rootDir, entry.name, file));
  }

  skills.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { available: true, skills };
}
