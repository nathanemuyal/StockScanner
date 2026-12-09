import type { ReactNode } from "react";

interface Props {
  title: string;
  /** optional node shown at the start/end of the header (e.g. back or logout button) */
  actions?: ReactNode;
  children?: ReactNode;
}

export default function Screen({ title, actions, children }: Props) {
  return (
    <div className="screen">
      <header className="screen-header">
        <h1>{title}</h1>
        {actions && <div className="screen-actions">{actions}</div>}
      </header>
      <main className="screen-body">{children}</main>
    </div>
  );
}
