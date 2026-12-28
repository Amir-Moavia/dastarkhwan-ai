import type { Page } from "../../types";

interface TopbarProps {
  currentPage: Page;
  userEmail: string;
  onSignOut: () => void;
  signOutError: string | null;
}

export function Topbar({ currentPage, userEmail, onSignOut, signOutError }: TopbarProps) {
  return (
    <header className="topbar">
      <div className="breadcrumb">
        Workspace <span>/</span> {currentPage}
      </div>
      <div className="topbar-right">
        <span className="environment-label">DEVELOPMENT</span>
        <span className="auth-user-email" title={userEmail}>{userEmail}</span>
        <button className="auth-signout-button" type="button" onClick={onSignOut}>Sign out</button>
        {signOutError && <span className="auth-signout-error" role="alert">{signOutError}</span>}
      </div>
    </header>
  );
}
