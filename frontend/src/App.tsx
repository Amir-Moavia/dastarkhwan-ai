import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { User } from "firebase/auth";
import type { CampaignRules, Customer, MenuItem, Page, SaleOrder } from "./types";
import {
  fetchCampaignRules,
  fetchCustomers,
  fetchMenu,
  fetchSales,
} from "./services/api";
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
import { createLatestRequestGuard } from "./utils/latestRequestGuard";
import {
  missingFirebaseConfig,
  signInWithGoogle,
  signOutCurrentUser,
  subscribeToAuthState,
} from "./services/firebase";

interface ResourceState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

type DashboardEndpoint = "customers" | "sales" | "menu" | "campaignRules";

function initialResource<T>(): ResourceState<T> {
  return { data: null, loading: true, error: null };
}

function ResourceFeedback<T>({
  name,
  resource,
  onRetry,
}: {
  name: string;
  resource: ResourceState<T>;
  onRetry: () => void;
}) {
  if (resource.error) {
    return (
      <ErrorNotice
        title={`Unable to load ${name}`}
        message={resource.error}
        onRetry={onRetry}
      />
    );
  }
  if (resource.loading && resource.data === null) {
    return <LoadingNotice message={`Loading ${name} from the backend...`} />;
  }
  return null;
}

function AppShell({ user, onSignOut, signOutError }: {
  user: User;
  onSignOut: () => void;
  signOutError: string | null;
}) {
  const [page, setPage] = useState<Page>("Overview");
  const [customers, setCustomers] = useState<ResourceState<Customer[]>>(initialResource);
  const [sales, setSales] = useState<ResourceState<SaleOrder[]>>(initialResource);
  const [menu, setMenu] = useState<ResourceState<MenuItem[]>>(initialResource);
  const [campaignRules, setCampaignRules] = useState<ResourceState<CampaignRules>>(initialResource);
  const requestGuard = useRef(createLatestRequestGuard<DashboardEndpoint>());
  const controllers = useRef<Record<DashboardEndpoint, AbortController | null>>({
    customers: null,
    sales: null,
    menu: null,
    campaignRules: null,
  });

  const runRequest = useCallback(async <T,>(
    key: DashboardEndpoint,
    loader: (signal: AbortSignal) => Promise<T>,
    update: Dispatch<SetStateAction<ResourceState<T>>>
  ) => {
    controllers.current[key]?.abort();
    const controller = new AbortController();
    controllers.current[key] = controller;
    const version = requestGuard.current.begin(key);
    update((current) => ({ ...current, loading: true, error: null }));
    try {
      const data = await loader(controller.signal);
      if (requestGuard.current.isCurrent(key, version) && !controller.signal.aborted) {
        update({ data, loading: false, error: null });
      }
    } catch (cause) {
      if (controller.signal.aborted || !requestGuard.current.isCurrent(key, version)) return;
      update((current) => ({
        ...current,
        loading: false,
        error: cause instanceof Error ? cause.message : "Unable to connect to the backend.",
      }));
    } finally {
      if (controllers.current[key] === controller) controllers.current[key] = null;
    }
  }, []);

  const loadCustomers = useCallback(
    () => runRequest("customers", fetchCustomers, setCustomers),
    [runRequest]
  );
  const loadSales = useCallback(
    () => runRequest("sales", fetchSales, setSales),
    [runRequest]
  );
  const loadMenu = useCallback(
    () => runRequest("menu", fetchMenu, setMenu),
    [runRequest]
  );
  const loadCampaignRules = useCallback(
    () => runRequest("campaignRules", fetchCampaignRules, setCampaignRules),
    [runRequest]
  );

  useEffect(() => {
    void loadCustomers();
    void loadSales();
    void loadMenu();
    void loadCampaignRules();
    return () => {
      Object.values(controllers.current).forEach((controller) => controller?.abort());
    };
  }, [loadCampaignRules, loadCustomers, loadMenu, loadSales]);

  const connected = Boolean(customers.data || sales.data || menu.data || campaignRules.data);
  const overviewReady = customers.data !== null && sales.data !== null && menu.data !== null;
  const customersReady = customers.data !== null && sales.data !== null;
  const menuReady = menu.data !== null && sales.data !== null;

  return (
    <div className="app-shell">
      <Sidebar currentPage={page} onNavigate={setPage} connected={connected} />
      <main className="main-content">
        <Topbar
          currentPage={page}
          userEmail={user.email ?? user.displayName ?? "Signed in"}
          onSignOut={onSignOut}
          signOutError={signOutError}
        />
        <div className="page-container">
          {page === "Overview" && (
            <>
              <ResourceFeedback name="customer data" resource={customers} onRetry={loadCustomers} />
              <ResourceFeedback name="sales data" resource={sales} onRetry={loadSales} />
              <ResourceFeedback name="menu data" resource={menu} onRetry={loadMenu} />
              {overviewReady && (
                <Overview data={{ customers: customers.data!, sales: sales.data!, menu: menu.data! }} />
              )}
            </>
          )}
          {page === "Sales Analysis" && (
            <>
              <ResourceFeedback name="sales data" resource={sales} onRetry={loadSales} />
              {sales.data && <Sales data={{ sales: sales.data }} />}
            </>
          )}
          {page === "Customers" && (
            <>
              <ResourceFeedback name="customer data" resource={customers} onRetry={loadCustomers} />
              <ResourceFeedback name="sales data" resource={sales} onRetry={loadSales} />
              {customersReady && <Customers data={{ customers: customers.data!, sales: sales.data! }} />}
            </>
          )}
          {page === "Menu Performance" && (
            <>
              <ResourceFeedback name="menu data" resource={menu} onRetry={loadMenu} />
              <ResourceFeedback name="sales data" resource={sales} onRetry={loadSales} />
              {menuReady && <MenuPerformance data={{ menu: menu.data!, sales: sales.data! }} />}
            </>
          )}
          {page === "AI Investigation" && <Investigation />}
          {page === "Campaigns" && (
            <>
              <ResourceFeedback name="campaign rules" resource={campaignRules} onRetry={loadCampaignRules} />
              <Campaigns campaignRules={campaignRules.data ?? undefined} />
            </>
          )}

          <footer className="page-footer">
            <span>DASTARKHWAN AI</span>
            <span>Decision support prototype · No campaigns are executed automatically.</span>
          </footer>
        </div>
      </main>
    </div>
  );
}

function AuthLoading() {
  return (
    <main className="auth-screen" aria-live="polite" aria-busy="true">
      <section className="auth-card">
        <p className="auth-eyebrow">RESTAURANT INTELLIGENCE</p>
        <h1>Dastarkhwan AI</h1>
        <p>Checking your sign-in status…</p>
      </section>
    </main>
  );
}

function SignInScreen({
  busy,
  error,
  onSignIn,
}: {
  busy: boolean;
  error: string | null;
  onSignIn: () => void;
}) {
  const configurationMessage = missingFirebaseConfig.length
    ? `Firebase web configuration is incomplete. Set: ${missingFirebaseConfig.join(", ")}.`
    : null;

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="auth-title">
        <p className="auth-eyebrow">RESTAURANT INTELLIGENCE</p>
        <h1 id="auth-title">Dastarkhwan AI</h1>
        <p>Sign in with your Google account to access the restaurant workspace.</p>
        {(configurationMessage || error) && (
          <p className="auth-error" role="alert">{configurationMessage ?? error}</p>
        )}
        <button
          className="auth-google-button"
          type="button"
          onClick={onSignIn}
          disabled={busy || Boolean(configurationMessage)}
        >
          {busy ? "Opening Google Sign-In…" : "Continue with Google"}
        </button>
      </section>
    </main>
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [signInBusy, setSignInBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  useEffect(() => {
    return subscribeToAuthState(
      (nextUser) => {
        setUser(nextUser);
        setAuthLoading(false);
        setAuthError(null);
      },
      () => {
        setAuthLoading(false);
        setAuthError("Unable to read Firebase sign-in state. Reload and try again.");
      }
    );
  }, []);

  const handleSignIn = async () => {
    setSignInBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch {
      setAuthError("Google Sign-In could not be completed. Check the authorized domain and try again.");
    } finally {
      setSignInBusy(false);
    }
  };

  const handleSignOut = async () => {
    setSignOutError(null);
    try {
      await signOutCurrentUser();
    } catch {
      setSignOutError("Sign-out could not be completed. Please try again.");
    }
  };

  if (authLoading) return <AuthLoading />;
  if (!user) {
    return <SignInScreen busy={signInBusy} error={authError} onSignIn={() => void handleSignIn()} />;
  }

  return (
    <WorkspaceProvider>
      <AppShell user={user} onSignOut={() => void handleSignOut()} signOutError={signOutError} />
    </WorkspaceProvider>
  );
}

export default App;
