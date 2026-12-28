import { useEffect, useMemo, useRef, useState } from "react";
import {
  SEGMENT_LABELS,
  type AgentQueryResponse,
  type CustomerSegmentName,
  type Customer,
  type SaleOrder,
} from "../types";
import { postAgentQuery } from "../services/api";
import { formatChannel, formatPkr } from "../utils/format";
import { MetricCard } from "../components/ui/MetricCard";
import { AgentInsightPanel } from "../components/ui/AgentInsightPanel";

interface CustomersProps {
  data: { customers: Customer[]; sales: SaleOrder[] };
}

const BACKEND_SEGMENTS: CustomerSegmentName[] = [
  "new",
  "never_purchased",
  "recently_inactive_high_ticket",
  "recently_inactive_low_ticket",
  "frequent",
  "high_ticket_active",
  "occasional",
];

export function Customers({ data }: CustomersProps) {
  const [referenceDate, setReferenceDate] = useState("2026-12-25");
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    data.customers[0]?.customer_id ?? ""
  );
  const [search, setSearch] = useState("");

  const [segLoading, setSegLoading] = useState(false);
  const [segError, setSegError] = useState<string | null>(null);
  const [segResponse, setSegResponse] = useState<AgentQueryResponse | null>(null);

  const [custLoading, setCustLoading] = useState(false);
  const [custError, setCustError] = useState<string | null>(null);
  const [custResponse, setCustResponse] = useState<AgentQueryResponse | null>(null);

  const segAbortRef = useRef<AbortController | null>(null);
  const custAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      segAbortRef.current?.abort();
      custAbortRef.current?.abort();
    };
  }, []);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.customers;
    return data.customers.filter(
      (c) =>
        c.customer_id.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q)
    );
  }, [data.customers, search]);

  const selectedCustomer = data.customers.find(
    (c) => c.customer_id === selectedCustomerId
  );

  const selectedOrders = useMemo(
    () =>
      data.sales
        .filter((o) => o.customer_id === selectedCustomerId)
        .sort((a, b) => b.order_date.localeCompare(a.order_date)),
    [data.sales, selectedCustomerId]
  );

  const selectedCompletedSpend = selectedOrders
    .filter((o) => o.order_status === "completed")
    .reduce((sum, o) => sum + o.total_amount_pkr, 0);

  async function runBackendSegmentation() {
    segAbortRef.current?.abort();
    const controller = new AbortController();
    segAbortRef.current = controller;
    setSegLoading(true);
    setSegError(null);
    setSegResponse(null);

    const message = `Call segmentCustomers with referenceDate "${referenceDate}". Report the exact customer count, total completed spend (PKR), and average ticket value (PKR) for each of the seven segments: ${BACKEND_SEGMENTS.join(", ")}. Do not invent figures.`;

    try {
      const res = await postAgentQuery({ message }, controller.signal);
      setSegResponse(res);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setSegError(err instanceof Error ? err.message : "Failed to run segmentCustomers.");
    } finally {
      setSegLoading(false);
    }
  }

  async function runIndividualAnalysis() {
    if (!selectedCustomerId) return;
    custAbortRef.current?.abort();
    const controller = new AbortController();
    custAbortRef.current = controller;
    setCustLoading(true);
    setCustError(null);
    setCustResponse(null);

    const message = `Call analyzeCustomer for customerId "${selectedCustomerId}". Summarize completed order count, cancelled order count, completed spend (PKR), average completed order value (PKR), channels used, and purchased items strictly from the tool output.`;

    try {
      const res = await postAgentQuery({ message }, controller.signal);
      setCustResponse(res);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setCustError(err instanceof Error ? err.message : "Failed to run analyzeCustomer.");
    } finally {
      setCustLoading(false);
    }
  }

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">CUSTOMER INTELLIGENCE</div>
          <h1>Customer segments</h1>
          <p>
            Segmentation is executed exclusively by the backend deterministic{" "}
            <code>segmentCustomers</code> tool — no competing client-side segmentation.
          </p>
        </div>
        <div className="heading-actions">
          <label className="field compact">
            <span>REFERENCE DATE</span>
            <input
              type="date"
              value={referenceDate}
              onChange={(e) => setReferenceDate(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn-primary"
            onClick={runBackendSegmentation}
            disabled={segLoading}
          >
            {segLoading ? "Segmenting..." : "Run backend segmentation"}
          </button>
        </div>
      </section>

      <section className="metrics-grid">
        <MetricCard
          label="TOTAL CUSTOMERS"
          value={data.customers.length.toLocaleString()}
          description="Profiles returned by GET /api/customers"
          symbol="ALL"
          featured
        />
        <MetricCard
          label="DEFINED SEGMENTS"
          value="7"
          description="Backend precedence-ordered segments"
          symbol="SEG"
        />
        <MetricCard
          label="SELECTED CUSTOMER"
          value={selectedCustomer?.customer_id ?? "—"}
          description={selectedCustomer ? `${selectedCustomer.name} · ${selectedCustomer.city}` : "Select a customer below"}
        />
        <MetricCard
          label="RECORDED COMPLETED SPEND"
          value={formatPkr(selectedCompletedSpend)}
          description={`${selectedOrders.filter((o) => o.order_status === "completed").length} completed orders`}
        />
      </section>

      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-heading">
          <div>
            <div className="eyebrow">BACKEND SEGMENT TAXONOMY</div>
            <h2>Supported segments</h2>
          </div>
          <span className="panel-tag">SOURCE OF TRUTH: BACKEND</span>
        </div>
        <div className="segment-tags">
          {BACKEND_SEGMENTS.map((seg) => (
            <div key={seg} className="segment-chip">
              <strong>{SEGMENT_LABELS[seg]}</strong>
              <span>{seg}</span>
            </div>
          ))}
        </div>
      </section>

      <AgentInsightPanel
        title="Backend segmentCustomers result"
        loading={segLoading}
        error={segError}
        response={segResponse}
        onDismiss={() => {
          setSegResponse(null);
          setSegError(null);
        }}
      />

      <section className="content-grid">
        <article className="panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">CUSTOMER DIRECTORY</div>
              <h2>Recorded profiles ({filteredCustomers.length})</h2>
            </div>
            <input
              type="search"
              className="search-input"
              placeholder="Search ID, name, city..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {filteredCustomers.length === 0 ? (
            <p className="empty-state">No customers match your search.</p>
          ) : (
            <div className="table-wrapper scrollable-table">
              <table>
                <thead>
                  <tr>
                    <th>CUSTOMER ID</th>
                    <th>NAME</th>
                    <th>CITY</th>
                    <th>REGISTERED</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCustomers.map((c) => (
                    <tr
                      key={c.customer_id}
                      className={`selectable-row ${c.customer_id === selectedCustomerId ? "selected" : ""}`}
                      onClick={() => setSelectedCustomerId(c.customer_id)}
                    >
                      <td className="order-id">{c.customer_id}</td>
                      <td>{c.name}</td>
                      <td>{c.city}</td>
                      <td>{c.registration_date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>

        <article className="panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">SELECTED RECORD</div>
              <h2>{selectedCustomer ? selectedCustomer.name : "No selection"}</h2>
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={runIndividualAnalysis}
              disabled={!selectedCustomerId || custLoading}
            >
              {custLoading ? "Analyzing..." : "Analyze customer"}
            </button>
          </div>

          {selectedCustomer ? (
            <>
              <div className="record-row">
                <span>Customer ID</span>
                <strong>{selectedCustomer.customer_id}</strong>
              </div>
              <div className="record-row">
                <span>City</span>
                <strong>{selectedCustomer.city}</strong>
              </div>
              <div className="record-row">
                <span>Registration date</span>
                <strong>{selectedCustomer.registration_date}</strong>
              </div>
              <div className="record-row">
                <span>Recorded orders in sales.json</span>
                <strong>{selectedOrders.length}</strong>
              </div>

              {selectedOrders.length === 0 ? (
                <p className="empty-state" style={{ marginTop: 14 }}>
                  No recorded orders for this customer.
                </p>
              ) : (
                <div className="table-wrapper" style={{ marginTop: 14 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>ORDER ID</th>
                        <th>DATE</th>
                        <th>CHANNEL</th>
                        <th>STATUS</th>
                        <th className="amount-cell">TOTAL</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedOrders.map((o) => (
                        <tr key={o.order_id}>
                          <td className="order-id">{o.order_id}</td>
                          <td>{o.order_date}</td>
                          <td>{formatChannel(o.channel)}</td>
                          <td>
                            <span className={`order-status ${o.order_status.toLowerCase()}`}>
                              {o.order_status}
                            </span>
                          </td>
                          <td className="amount-cell">{formatPkr(o.total_amount_pkr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : (
            <p className="empty-state">Select a customer row to inspect details.</p>
          )}
        </article>
      </section>

      <AgentInsightPanel
        title={`Backend analyzeCustomer result (${selectedCustomerId})`}
        loading={custLoading}
        error={custError}
        response={custResponse}
        onDismiss={() => {
          setCustResponse(null);
          setCustError(null);
        }}
      />
    </>
  );
}
