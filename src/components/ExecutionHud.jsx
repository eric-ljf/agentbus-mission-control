import { hudViewModel } from '../lib/selectors.js';
import '../styles/hud.css';

const COUNTS = [
  ['ready', 'Ready'],
  ['waiting', 'Waiting'],
  ['blocked', 'Blocked'],
  ['active', 'Active'],
];

function ActiveRow({ row }) {
  return (
    <li className="hud-active-row">
      <span className="hud-active-title">{row.title}</span>
      <span className="hud-active-meta">{`Agent: ${row.assigneeName}`}</span>
      <span className="hud-active-meta">{`Phase: ${row.phase ?? 'not set'}`}</span>
      {row.startedEarly && <span className="hud-flag">{row.startedEarlyLabel}</span>}
    </li>
  );
}

/**
 * Execution HUD: a header strip with the current Wave, the counts of ready, waiting, blocked and
 * active Tasks, and the active Tasks with their assignee, phase and started-early flag.
 * `plan` is the GET /api/plan response, or null while it is not loaded.
 */
export default function ExecutionHud({ plan, connectionLost = false }) {
  const vm = hudViewModel(plan);

  return (
    <section role="region" aria-label="Execution HUD" className="hud">
      <h2 className="hud-title">Execution HUD</h2>

      {connectionLost && (
        <p role="status" className="hud-notice">
          Connection lost. The HUD may be out of date until the connection returns.
        </p>
      )}

      {!vm.loaded ? (
        <p className="hud-message">Plan not loaded</p>
      ) : (
        <>
          <div className="hud-strip">
            <p className="hud-wave">
              <span className="hud-label">Current wave</span>{' '}
              <strong>{vm.currentWaveLabel}</strong>
            </p>
            <dl className="hud-counts">
              {COUNTS.map(([key, label]) => (
                <div key={key} className="hud-count">
                  <dt>{label}</dt>
                  <dd>{vm.counts[key]}</dd>
                </div>
              ))}
            </dl>
          </div>

          {vm.emptyMessage ? (
            <p className="hud-message">{vm.emptyMessage}</p>
          ) : vm.active.length === 0 ? (
            <p className="hud-message">No active tasks</p>
          ) : (
            <ul className="hud-active" aria-label="Active tasks">
              {vm.active.map((row) => (
                <ActiveRow key={row.taskId} row={row} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
