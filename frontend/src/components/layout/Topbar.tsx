import type { Page } from "../../types";

interface TopbarProps {
  currentPage: Page;
}

export function Topbar({ currentPage }: TopbarProps) {
  return (
    <header className="topbar">
      <div className="breadcrumb">
        Workspace <span>/</span> {currentPage}
      </div>
      <div className="topbar-right">
        <span className="environment-label">DEVELOPMENT</span>
        <div className="user-avatar">AM</div>
      </div>
    </header>
  );
}
