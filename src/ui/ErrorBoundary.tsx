import { Component, type ErrorInfo, type ReactNode } from 'react';
import { BIG_BUTTON } from './grades.ts';

interface Props {
  readonly children: ReactNode;
  /** Leaves the failed screen (the boundary resets itself first). */
  readonly onHome: () => void;
  /** Loads the page again; a screen's code may be gone after an update. */
  readonly onReload: () => void;
}

interface State {
  readonly failed: boolean;
}

/**
 * The last line of defence: a screen that throws while rendering (or whose lazy chunk fails to
 * download) shows a way out instead of a blank page. Data is safe in IndexedDB either way. Give it
 * a `key` per screen so that navigating away clears the error.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Screen failed to render', error, info.componentStack);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex flex-1 flex-col gap-3">
        <div role="alert" className="flex flex-1 flex-col justify-center gap-3 text-center">
          <h2 className="text-2xl font-bold">Something went wrong</h2>
          <p>
            This screen could not be shown. Your words and reviews are still saved on this device.
          </p>
        </div>
        <button type="button" onClick={this.props.onReload} className={`${BIG_BUTTON} bg-primary`}>
          Reload the app
        </button>
        <button
          type="button"
          onClick={() => {
            this.setState({ failed: false });
            this.props.onHome();
          }}
          className="min-h-11 touch-manipulation rounded-lg border border-grid-strong font-medium"
        >
          Back to home
        </button>
      </div>
    );
  }
}
