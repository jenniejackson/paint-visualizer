/**
 * Catches a crash while drawing a screen, so the app shows what went wrong and
 * a way out instead of a blank page.
 */
import { Component, type ReactNode } from 'react'

interface State { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error) {
    console.error('Screen crashed', error)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <main className="crash">
        <h1>Something went wrong</h1>
        <p>Your rooms and paint are saved. Reload to carry on.</p>
        <div className="crash-actions">
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
          <button type="button" className="btn" onClick={() => { window.location.hash = '#/'; window.location.reload() }}>Back to rooms</button>
        </div>
        <details>
          <summary>Details for a bug report</summary>
          <pre>{String(error.stack || error.message || error)}</pre>
        </details>
      </main>
    )
  }
}
