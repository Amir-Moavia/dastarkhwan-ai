import { useCallback, useEffect, useState } from "react";
import type { DashboardData, Page } from "./types";
import { fetchDashboardData } from "./services/api";
import { Sidebar } from "./components/layout/Sidebar";
import { Topbar } from "./components/layout/Topbar";
import { ErrorNotice, LoadingNotice } from "./components/ui/StateNotices";
import { Overview } from "./pages/Overview";
import { Sales } from "./pages/Sales";
import { Customers } from "./pages/Customers";
import { MenuPerformance } from "./pages/MenuPerformance";
import { Investigation } from "./pages/Investigation";
import { Campaigns } from "./pages/Campaigns";
import { WorkspaceProvider } from "./state/WorkspaceContext";

function AppShell() {
  const [page, setPage] = useState<Page>("Overview");
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async (signal?: AbortSignal) => {
    try {
      setLoading(true);
      setError(null);
      const loaded = await fetchDashboardData(signal);
      setData(loaded);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to the backend."
      );
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadDashboard(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadDashboard]);

  return (
    <div className="app-shell">
      <Sidebar currentPage={page} onNavigate={setPage} connected={Boolean(data)} />

      <main className="main-content">
        <Topbar currentPage={page} />

        <div className="page-container">
          {loading && (
            <LoadingNotice message="Loading restaurant data from your backend..." />
          )}

          {error && (
            <ErrorNotice
              title="Unable to load dashboard data"
              message={error}
              onRetry={() => loadDashboard()}
            />
          )}

          {data && (
            <>
              {page === "Overview" && <Overview data={data} />}
              {page === "Sales Analysis" && <Sales data={data} />}
              {page === "Customers" && <Customers data={data} />}
              {page === "Menu Performance" && <MenuPerformance data={data} />}
              {page === "AI Investigation" && <Investigation />}
              {page === "Campaigns" && <Campaigns data={data} />}
            </>
          )}

          <footer className="page-footer">
            <span>DASTARKHWAN AI</span>
            <span>
              Decision support prototype · No campaigns are executed automatically.
            </span>
          </footer>
        </div>
      </main>
    </div>
  );
}

function App() {
  return (
    <WorkspaceProvider>
      <AppShell />
    </WorkspaceProvider>
  );
}

export default App;
