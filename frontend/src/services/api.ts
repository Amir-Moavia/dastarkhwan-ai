import type {
  AgentQueryRequest,
  AgentQueryResponse,
  CampaignRules,
  Customer,
  DashboardData,
  MenuItem,
  SaleOrder,
} from "../types";

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    const errObj =
      body && typeof body === "object" && "error" in body
        ? (body as { error?: unknown }).error
        : undefined;
    if (errObj && typeof errObj === "object" && "message" in errObj) {
      const typed = errObj as { code?: string; message?: string };
      throw new ApiError(
        typed.message || "The backend returned an error.",
        res.status,
        typed.code
      );
    }
    throw new ApiError(
      typeof errObj === "string"
        ? errObj
        : `Request failed with status ${res.status}.`,
      res.status
    );
  }

  return body as T;
}

export async function fetchDashboardData(signal?: AbortSignal): Promise<DashboardData> {
  const [customers, sales, menu, campaignRules] = await Promise.all([
    fetchJson<{ count: number; data: Customer[] }>("/api/customers", { signal }),
    fetchJson<{ count: number; data: SaleOrder[] }>("/api/sales", { signal }),
    fetchJson<{ count: number; data: MenuItem[] }>("/api/menu", { signal }),
    fetchJson<{ data: CampaignRules }>("/api/campaign-rules", { signal }),
  ]);

  return {
    customers: customers.data,
    sales: sales.data,
    menu: menu.data,
    campaignRules: campaignRules.data,
  };
}

export async function postAgentQuery(
  payload: AgentQueryRequest,
  signal?: AbortSignal
): Promise<AgentQueryResponse> {
  return fetchJson<AgentQueryResponse>("/api/agent/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}
