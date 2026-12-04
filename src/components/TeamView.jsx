import { teamViewModel } from '../lib/selectors.js';
import '../styles/team.css';

function TaskRow({ task, onOpenTask }) {
  return (
    <li className="team-task">
      <span className="team-task-title">
        {onOpenTask ? (
          <button type="button" className="team-task-open" onClick={() => onOpenTask(task.id)}>
            {task.title}
          </button>
        ) : (
          task.title
        )}
      </span>
      <span className="team-task-meta">{`Status: ${task.status}`}</span>
      <span className="team-task-meta">{`Phase: ${task.phase ?? 'not set'}`}</span>
    </li>
  );
}

/**
 * Team view: one section per Agent with its open Tasks (title, status, phase), then an
 * "Unassigned" section when open Tasks have no assignee. Done Tasks are not listed.
 * Pass either `state` ({ agents, tasks }, the shape teamViewModel takes) or the `agents` and
 * `tasks` arrays. `state` takes precedence when both are given.
 */
export default function TeamView({ state, agents, tasks, onOpenTask }) {
  const source = state ?? { agents: agents ?? [], tasks: tasks ?? [] };
  const vm = teamViewModel(source);

  return (
    <section className="team" aria-labelledby="team-title">
      <h2 className="team-title" id="team-title">
        Team
      </h2>

      {vm.groups.length === 0 && vm.unassigned.length === 0 && (
        <p className="team-empty">No agents exist.</p>
      )}

      <div className="team-groups">
      {vm.groups.map((group) => {
        const headingId = `team-agent-${group.agentId}`;
        return (
          <section className="team-group" key={group.agentId} aria-labelledby={headingId}>
            <h3 className="team-group-name" id={headingId}>
              {group.name}
            </h3>
            {group.emptyMessage ? (
              <p className="team-empty">{group.emptyMessage}</p>
            ) : (
              <ul className="team-task-list" aria-label={`${group.name} open tasks`}>
                {group.tasks.map((task) => (
                  <TaskRow key={task.id} task={task} onOpenTask={onOpenTask} />
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {vm.unassigned.length > 0 && (
        <section className="team-group" aria-labelledby="team-unassigned">
          <h3 className="team-group-name" id="team-unassigned">
            Unassigned
          </h3>
          <ul className="team-task-list" aria-label="Unassigned open tasks">
            {vm.unassigned.map((task) => (
              <TaskRow key={task.id} task={task} onOpenTask={onOpenTask} />
            ))}
          </ul>
        </section>
      )}
      </div>
    </section>
  );
}
