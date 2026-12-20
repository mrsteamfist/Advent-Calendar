import type { ReactNode } from "react";
import "../_group.css";

const previewBase = "/__mockup/preview/advent-calendar-flow";

const routeMap = {
  dashboard: `${previewBase}/Dashboard`,
  generator: `${previewBase}/Generator`,
  guide: `${previewBase}/CalendarGuide`,
  login: `${previewBase}/SignIn`,
};

type AppLayoutProps = {
  children: ReactNode;
  active?: "dashboard" | "generator" | "guide";
  signedIn?: boolean;
};

export function AppLayout({ children, active, signedIn = true }: AppLayoutProps) {
  return (
    <div className="advent-flow">
      <header className="advent-flow__topbar">
        <a className="advent-flow__brand" href={signedIn ? routeMap.dashboard : routeMap.login}>
          <span className="advent-flow__brand-mark" aria-hidden="true">
            24
          </span>
          <span className="advent-flow__brand-name">My Advent Calendar</span>
        </a>

        {signedIn ? (
          <>
            <nav className="advent-flow__nav" aria-label="Main navigation">
              <a
                className="advent-flow__nav-link"
                data-active={active === "dashboard"}
                href={routeMap.dashboard}
              >
                My calendars
              </a>
              <a
                className="advent-flow__nav-link"
                data-active={active === "generator"}
                href={routeMap.generator}
              >
                Create
              </a>
            </nav>
            <a className="advent-flow__profile" href={routeMap.dashboard} aria-label="Account">
              M
            </a>
          </>
        ) : (
          <a className="advent-flow__nav-link" href={routeMap.dashboard}>
            Preview dashboard
          </a>
        )}
      </header>
      <main className="advent-flow__main">{children}</main>
    </div>
  );
}
