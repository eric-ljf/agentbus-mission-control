import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import SkillInventory from './SkillInventory.jsx';

const validSkill = {
  name: 'coordinate-task',
  description: 'Coordinate one task from start to review.',
  kind: 'coordinate',
  statuses: ['In Progress', 'In Review'],
  phases: ['Executing', 'Reviewing'],
  activity: ['task_status_changed', 'handoff_recorded'],
  reviewGate: 'human',
  path: '.kiro/skills/coordinate-task/SKILL.md',
  valid: true,
  reason: null,
};

const invalidSkill = {
  name: 'broken-skill',
  description: '',
  kind: '',
  statuses: [],
  phases: [],
  activity: [],
  reviewGate: '',
  path: '.kiro/skills/broken-skill/SKILL.md',
  valid: false,
  reason: 'missing_frontmatter',
};

describe('SkillInventory', () => {
  it('shows No skill folder found when the skills directory is missing', () => {
    render(<SkillInventory inventory={{ available: false, skills: [] }} />);
    expect(screen.getByText('No skill folder found')).toBeTruthy();
  });

  it('renders each skill with its name, kind, mapping lists and validity label', () => {
    render(<SkillInventory inventory={{ available: true, skills: [validSkill, invalidSkill] }} />);

    expect(screen.getByRole('heading', { name: 'coordinate-task' })).toBeTruthy();
    expect(screen.getByText('Coordinate one task from start to review.')).toBeTruthy();
    expect(screen.getByText('Kind: coordinate')).toBeTruthy();
    expect(screen.getByText('In Progress, In Review')).toBeTruthy();
    expect(screen.getByText('Executing, Reviewing')).toBeTruthy();
    expect(screen.getByText('task_status_changed, handoff_recorded')).toBeTruthy();
    expect(screen.getByText('human')).toBeTruthy();
    expect(screen.getByText('Valid')).toBeTruthy();
    expect(screen.getByText('Invalid')).toBeTruthy();
  });

  it('shows the reason text for an invalid skill', () => {
    render(<SkillInventory inventory={{ available: true, skills: [invalidSkill] }} />);
    expect(screen.getByRole('heading', { name: 'broken-skill' })).toBeTruthy();
    expect(
      screen.getByText('SKILL.md has no frontmatter block at the top of the file.'),
    ).toBeTruthy();
  });

  it('shows the read-only note', () => {
    render(<SkillInventory inventory={{ available: true, skills: [validSkill] }} />);
    expect(screen.getByText(/Skills are documentation for agents/)).toBeTruthy();
  });

  it('contains no button, link, form or input that could run a skill', () => {
    const { container } = render(
      <SkillInventory inventory={{ available: true, skills: [validSkill, invalidSkill] }} />,
    );
    expect(container.querySelectorAll('button, a, form, input, select, textarea')).toHaveLength(0);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
