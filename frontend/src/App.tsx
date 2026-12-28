import ReportComposer from "./ReportComposer";
import "./App.css";
import AccountPage from "./AccountPage";
import { RadioTower, Shield, UserRound } from "lucide-react";
import { useSyncExternalStore } from "react";
import { AppLink } from "./AppLink";
import { useViewer } from "./lib/viewer";
import { LiveList, UserPage } from "./PublicStreams";
import { ViewerProvider } from "./ViewerContext";

function subscribeToPath(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

function StaffNavLink({ path, showIcon }: { path: string; showIcon: boolean }) {
  const viewer = useViewer();
  if (!viewer.staff) return null;
  return <AppLink href="/staff" aria-current={path === "/staff" ? "page" : undefined}>
    {showIcon && <Shield aria-hidden="true" className="nav-icon" />}Staff
  </AppLink>;
}

export default function App() {
  const path = useSyncExternalStore(subscribeToPath, () => window.location.pathname).replace(/\/$/, "") || "/";
  const user = /^\/([a-f0-9]{64})$/i.exec(path) ?? /^\/users\/([a-z0-9][a-z0-9_-]{2,23})$/i.exec(path);

  const invitee = /^\/broadcasting\/invitations\/([a-f0-9]{64}|@[a-z0-9][a-z0-9_-]{2,23})$/i.exec(path)?.[1];
  const invitations = !!invitee || path === "/broadcasting/invitations";
  const broadcasting = invitations || path === "/broadcasting" || path === "/account/broadcasting" || path === "/broadcasting/playback";
  const staffPage = path === "/staff";
  const accountPage = invitations ? "/broadcasting/invitations" : broadcasting ? "/broadcasting" : staffPage || path === "/account" || path === "/sign-in" || path === "/sign-up" || path === "/recover-account" || path === "/reset-password" ? path : null;
  let page;
  if (path === "/") page = <LiveList />;
  else if (accountPage) page = <AccountPage page={accountPage} invitee={invitee} />;
  else if (user) page = <UserPage key={user[1]} accountID={user[1]} />;
  else page = <main className="public-page"><h1>Page not found</h1><AppLink href="/">Browse live streams</AppLink></main>;

  return <ViewerProvider>
    <header className={user ? "site-header on-user-page" : "site-header"}>
      <AppLink href="/" className="site-name">Mitemau</AppLink>
      {broadcasting && !invitations && <AppLink href="/" className="studio-home-link">Home</AppLink>}
      <nav aria-label="Main navigation">
        <AppLink href="/" aria-current={path === "/" ? "page" : undefined}>Live streams</AppLink>
        <AppLink href="/broadcasting" aria-current={broadcasting && !invitations ? "page" : undefined}>
          {user && <RadioTower aria-hidden="true" className="nav-icon" />}Broadcasting
        </AppLink>
        <AppLink href="/account" aria-current={path === "/account" ? "page" : undefined}>
          {user && <UserRound aria-hidden="true" className="nav-icon" />}Account
        </AppLink>
        <StaffNavLink path={path} showIcon={!!user} />
      </nav>
    </header>
    <ReportComposer key={accountPage ? "/account" : path}>{page}</ReportComposer>
  </ViewerProvider>;
}
