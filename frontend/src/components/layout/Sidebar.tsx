import type { Page } from "../../types";

interface SidebarProps {
  currentPage: Page;
  onNavigate: (page: Page) => void;
  connected: boolean;
}

const navigation: { label: Page; group: string }[] = [
  { label: "Overview", group: "WORKSPACE" },
  { label: "Sales Analysis", group: "INTELLIGENCE" },
  { label: "Customers", group: "INTELLIGENCE" },
  { label: "Menu Performance", group: "INTELLIGENCE" },
  { label: "AI Investigation", group: "MANAGEMENT" },
  { label: "Campaigns", group: "MANAGEMENT" },
];

export function Sidebar({ currentPage, onNavigate, connected }: SidebarProps) {
  const groupedNavigation = navigation.reduce<Record<string, typeof navigation>>(
    (groups, item) => {
      groups[item.group] ??= [];
      groups[item.group].push(item);
      return groups;
    },
    {}
  );

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">D</div>
        <div>
          <div className="brand-name">Dastarkhwan</div>
          <div className="brand-caption">RESTAURANT INTELLIGENCE</div>
        </div>
      </div>

      <div className="restaurant-switcher">
        <div className="restaurant-avatar">R</div>
        <div className="restaurant-info">
          <strong>Restaurant workspace</strong>
          <span>Business overview</span>
        </div>
        <span className="switcher-arrow">⌄</span>
      </div>

      <nav className="navigation">
        {Object.entries(groupedNavigation).map(([group, items]) => (
          <div className="nav-group" key={group}>
            <div className="nav-heading">{group}</div>

            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                className={`nav-item ${currentPage === item.label ? "active" : ""}`}
                onClick={() => onNavigate(item.label)}
              >
                <span className="nav-indicator" />
                {item.label}
              </button>
            ))}
          </div>
        ))}
      </nav>

      <div className="sidebar-footer">
        <div className="connection-indicator">
          <span className={`status-dot ${connected ? "online" : ""}`} />
          {connected ? "Backend connected" : "Checking connection"}
        </div>
        <div className="sidebar-version">BuildSprint 2026 · Prototype</div>
      </div>
    </aside>
  );
}
