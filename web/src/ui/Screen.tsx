import { useRef, type ReactNode } from "react";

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

const ADMIN_TAPS = 7;
const TAP_WINDOW_MS = 4000;

/** Hidden shortcut for the admin: 7 quick taps on the title go to /admin (it still needs the admin's login). */
function useAdminTaps() {
  const taps = useRef<number[]>([]);
  return () => {
    if (location.pathname.startsWith("/admin")) return;
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < TAP_WINDOW_MS), now];
    if (taps.current.length >= ADMIN_TAPS) { taps.current = []; location.assign("/admin"); }
  };
}

export default function Screen({ title, actions, children }: Props) {
  const onTitleTap = useAdminTaps();
  return (
    <div className="screen">
      <header className="screen-header">
        <h1 onClick={onTitleTap}>{title}</h1>
        {actions && <div className="screen-actions">{actions}</div>}
      </header>
      {children !== undefined && <main className="screen-body">{children}</main>}
    </div>
  );
}
