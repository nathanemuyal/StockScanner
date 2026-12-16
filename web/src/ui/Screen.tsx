import type { ReactNode } from "react";

interface Props {
  title: string;
  /** optional node shown at the start/end of the header (e.g. back or logout button) */
  actions?: ReactNode;
  children?: ReactNode;
}

/** Spinner + text, used while data loads. */
export function Loading({ children = "טוען…" }: { children?: ReactNode }) {
  return <div className="loading" role="status"><span className="spinner" aria-hidden="true" />{children}</div>;
}

export default function Screen({ title, actions, children }: Props) {
  return (
    <div className="screen">
      <header className="screen-header">
        <h1>{title}</h1>
        {actions && <div className="screen-actions">{actions}</div>}
      </header>
      {children !== undefined && <main className="screen-body">{children}</main>}
    </div>
  );
}
