/**
 * A3-G (A3 §4 C5, findings F30 / DX-391) · a module that fails says so.
 *
 * Without a boundary a lazy chunk that fails to load (`Failed to fetch
 * dynamically imported module`, `net::ERR_NETWORK_CHANGED`) or a render that
 * throws leaves the content pane blank for as long as the reader waits. This
 * boundary wraps each registry module in the shell's content pane: the rail,
 * the top bar and the palette stay usable, and the pane names what failed,
 * offers Retry (a reload for a chunk, because `lazy()` keeps a rejected import)
 * and Back. It resets when the path changes, so leaving the failed screen
 * leaves its error behind. It reads nothing and reports nothing.
 */
import { Component, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

export const MODULE_ERROR_COPY = {
  chunk: "This module could not be loaded. The connection may have changed; nothing was sent or changed. Retry loads it again.",
  render: "This screen stopped with an error. Nothing was sent or changed. Retry draws it again; Back returns to the previous screen.",
} as const;

/** A failed dynamic import or its CSS preload, as Vite / browsers word it. */
export function isChunkLoadError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading chunk \S+ failed|Unable to preload CSS for \S+/i.test(text);
}

interface BoundaryProps {
  label: string;
  resetKey: string;
  children: ReactNode;
  /** Tests: what Retry does for a chunk (default: reload the page). */
  reload?: () => void;
}

class Boundary extends Component<BoundaryProps, { error: unknown; key: string; tries: number }> {
  state = { error: null as unknown, key: this.props.resetKey, tries: 0 };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  static getDerivedStateFromProps(props: BoundaryProps, state: { error: unknown; key: string; tries: number }) {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey, tries: state.tries };
  }

  render() {
    const { error, tries } = this.state;
    if (error === null) return <Retried key={tries}>{this.props.children}</Retried>;
    const chunk = isChunkLoadError(error);
    const retry = () => (chunk ? (this.props.reload ?? (() => window.location.reload()))() : this.setState({ error: null, tries: tries + 1 }));
    return (
      <div className="flex flex-col items-center gap-2 py-12" data-state="failed" data-module-error={chunk ? "chunk" : "render"} role="alert">
        <div className="mono text-[12px] text-ink-faint">
          <span aria-hidden="true">×</span> {this.props.label} · {chunk ? "module not loaded" : "screen error"}
        </div>
        <div className="max-w-md text-center text-[13px] text-ink-soft">{chunk ? MODULE_ERROR_COPY.chunk : MODULE_ERROR_COPY.render}</div>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost mt-2" onClick={retry} data-action="module-retry">
            Retry
          </button>
          <button type="button" className="btn-ghost mt-2" onClick={() => window.history.back()} data-action="module-back">
            Back
          </button>
        </div>
      </div>
    );
  }
}

/** A fresh subtree per retry, so a render error is drawn again from scratch. */
function Retried({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function ModuleErrorBoundary({ label, children, reload }: { label: string; children: ReactNode; reload?: () => void }) {
  const { pathname } = useLocation();
  return (
    <Boundary label={label} resetKey={pathname} reload={reload}>
      {children}
    </Boundary>
  );
}
