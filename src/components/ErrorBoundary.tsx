import { Component, type ReactNode } from "react";
import { DEFAULT_FILTERS } from "../lib/filters";
import { DEFAULT_ORIGIN } from "../lib/trek";
import { encodeState } from "../lib/urlState";

/**
 * The last resort (spec 33): without a boundary, one error while rendering
 * makes React remove the whole app and leaves a blank page. React already
 * logs the error itself, so this only gives the person a way on.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" className="p-6 text-center">
        <h1 className="font-display text-xl font-bold">Something went wrong</h1>
        <p>Trailward stopped working on this view.</p>
        <button type="button" onClick={() => location.reload()} className="p-4 underline">
          Reload
        </button>
        {/* The view is in the URL, so if the view is the cause a reload meets
            it again: this drops it. It names the default place, or the app
            would open at the saved one. */}
        <a
          href={`${import.meta.env.BASE_URL}?${encodeState(DEFAULT_ORIGIN, DEFAULT_FILTERS)}`}
          className="p-4 underline"
        >
          Start over
        </a>
      </main>
    );
  }
}
