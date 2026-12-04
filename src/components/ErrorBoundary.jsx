import { Component } from 'react';

/**
 * Catches a render error below it and shows a recovery message instead of a blank page.
 * The data lives in the API, so reloading the page is always safe.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[ui] render failed:', error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="error-boundary">
        <h2>Something went wrong on this screen</h2>
        <p className="muted">Your tasks are saved by the API. Reloading the page is safe.</p>
        <p className="error-text">{error.message || String(error)}</p>
        <div className="error-boundary-actions">
          <button type="button" className="btn" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
