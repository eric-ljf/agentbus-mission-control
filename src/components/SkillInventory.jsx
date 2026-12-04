import '../styles/team.css';

export const SKILL_NOTE =
  'Skills are documentation for agents. Running one is not available from this screen.';

// Human text for the reason codes that server/domain/skills.js returns for invalid skills.
const REASON_TEXT = {
  missing_frontmatter: 'SKILL.md has no frontmatter block at the top of the file.',
  missing_name: 'The frontmatter has no name.',
  name_mismatch: 'The name in SKILL.md does not match its folder name.',
  unreadable: 'SKILL.md could not be read.',
};

function listText(items) {
  return items.length > 0 ? items.join(', ') : 'None';
}

function SkillCard({ skill }) {
  const reasonText = skill.valid ? null : (REASON_TEXT[skill.reason] ?? skill.reason ?? 'Invalid skill');
  return (
    <li className="skill-card">
      <div className="skill-head">
        <h3 className="skill-name">{skill.name}</h3>
        <span className={`skill-validity ${skill.valid ? 'skill-valid' : 'skill-invalid'}`}>
          {skill.valid ? 'Valid' : 'Invalid'}
        </span>
      </div>
      <p className="skill-kind">{`Kind: ${skill.kind || 'not set'}`}</p>
      {skill.description ? (
        <p className="skill-description">{skill.description}</p>
      ) : (
        <p className="skill-description muted">No description</p>
      )}
      {reasonText && <p className="skill-reason error-text">{reasonText}</p>}
      <dl className="skill-fields">
        <div>
          <dt>Task statuses</dt>
          <dd>{listText(skill.statuses ?? [])}</dd>
        </div>
        <div>
          <dt>Task phases</dt>
          <dd>{listText(skill.phases ?? [])}</dd>
        </div>
        <div>
          <dt>Activity events</dt>
          <dd>{listText(skill.activity ?? [])}</dd>
        </div>
        <div>
          <dt>Review gate</dt>
          <dd>{skill.reviewGate || 'None'}</dd>
        </div>
      </dl>
      <p className="skill-path muted">{`File: ${skill.path}`}</p>
    </li>
  );
}

/**
 * Read-only Skill inventory built from the GET /api/skills response `{ available, skills }`.
 * It has no run, execute, approve or enable control.
 */
export default function SkillInventory({ inventory, loading = false, error = null }) {
  const errorText = typeof error === 'string' ? error : error?.message;

  let body;
  if (loading) {
    body = <p className="skill-message" role="status">Loading skills…</p>;
  } else if (error) {
    body = (
      <p className="skill-message error-text" role="alert">
        {`Could not load skills.${errorText ? ` ${errorText}` : ''}`}
      </p>
    );
  } else if (!inventory) {
    body = <p className="skill-message">Skills not loaded.</p>;
  } else if (!inventory.available) {
    body = <p className="skill-message">No skill folder found</p>;
  } else if ((inventory.skills ?? []).length === 0) {
    body = <p className="skill-message">No skills listed.</p>;
  } else {
    body = (
      <ul className="skill-list" aria-label="Skills">
        {inventory.skills.map((skill) => (
          <SkillCard key={skill.name} skill={skill} />
        ))}
      </ul>
    );
  }

  return (
    <section className="skills" aria-labelledby="skills-title">
      <h2 className="skills-title" id="skills-title">
        Skills
      </h2>
      <p className="skills-note">{SKILL_NOTE}</p>
      {body}
    </section>
  );
}
