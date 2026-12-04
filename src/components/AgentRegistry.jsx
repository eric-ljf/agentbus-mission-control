import { useEffect, useRef, useState } from 'react';
import '../styles/registry.css';

export const AGENT_STATUSES = ['online', 'busy', 'offline'];

const LABELS = { online: 'Online', busy: 'Busy', offline: 'Offline' };

/**
 * Agent list with status badge and status select.
 * The select is controlled by `agent.status` from props, so after a failed change it
 * keeps showing the agent's actual (previous) status and an inline error is shown.
 */
export default function AgentRegistry({ agents = [], onSetStatus, loading = false }) {
  const [errors, setErrors] = useState({}); // agentId -> message
  const [pending, setPending] = useState({}); // agentId -> true
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function handleChange(agent, next) {
    if (next === agent.status) return;
    setErrors((e) => ({ ...e, [agent.id]: null }));
    setPending((p) => ({ ...p, [agent.id]: true }));
    try {
      await onSetStatus(agent.id, next);
    } catch (err) {
      if (alive.current) {
        const detail = err?.message ? ` ${err.message}` : '';
        setErrors((e) => ({
          ...e,
          [agent.id]: `Status change was not saved.${detail}`,
        }));
      }
    } finally {
      if (alive.current) setPending((p) => ({ ...p, [agent.id]: false }));
    }
  }

  return (
    <section className="registry" aria-labelledby="registry-title">
      <h2 className="registry-title" id="registry-title">
        Agents
      </h2>
      {agents.length === 0 ? (
        loading ? (
          <p className="registry-loading">Loading agents…</p>
        ) : (
          <p className="registry-empty">No agents exist.</p>
        )
      ) : (
        <ul className="registry-list">
          {agents.map((agent) => {
            const selectId = `agent-status-${agent.id}`;
            const errorId = `agent-error-${agent.id}`;
            const error = errors[agent.id];
            return (
              <li className="registry-item" key={agent.id} data-testid={`agent-${agent.id}`}>
                <div className="registry-head">
                  <span className="registry-name">{agent.name}</span>
                  <span className={`badge status-${agent.status}`}>
                    {LABELS[agent.status] ?? agent.status}
                  </span>
                </div>
                <p className="registry-role">{agent.role}</p>
                {agent.tags?.length > 0 && (
                  <ul className="registry-tags" aria-label={`${agent.name} tags`}>
                    {agent.tags.map((tag) => (
                      <li className="tag-chip" key={tag}>
                        {tag}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="registry-status-row">
                  <label htmlFor={selectId}>Status</label>
                  <select
                    id={selectId}
                    className="registry-select"
                    value={agent.status}
                    disabled={Boolean(pending[agent.id])}
                    aria-describedby={error ? errorId : undefined}
                    onChange={(e) => handleChange(agent, e.target.value)}
                  >
                    {AGENT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
                {error && (
                  <p className="registry-error error-text" id={errorId} role="alert">
                    {error}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
