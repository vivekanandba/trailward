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
      <main
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-4 bg-white p-6 text-center text-trail-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <h1 className="font-display text-xl font-bold">Something went wrong</h1>
        <p className="text-sm">Trailward stopped working on this view.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-full bg-trail-600 px-4 py-2 text-sm font-medium text-white hover:bg-trail-700"
        >
          Reload
        </button>
        {/* The view is in the URL, so if the view is the cause a reload meets
            it again: this drops it. It names the default place, or the app
            would open at the saved one. */}
        <a
          href={`${import.meta.env.BASE_URL}?${encodeState(DEFAULT_ORIGIN, DEFAULT_FILTERS)}`}
          className="text-sm font-medium underline"
        >
          Start over
        </a>
      </main>
    );
  }
}
