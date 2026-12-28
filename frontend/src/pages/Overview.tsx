import type { Customer, MenuItem, SaleOrder } from "../types";
import { formatChannel, formatPkr } from "../utils/format";
import { MetricCard } from "../components/ui/MetricCard";

interface OverviewProps {
  data: { customers: Customer[]; menu: MenuItem[]; sales: SaleOrder[] };
}

export function Overview({ data }: OverviewProps) {
  const completedOrders = data.sales.filter(
    (order) => order.order_status.toLowerCase() === "completed"
  );
  const cancelledOrders = data.sales.filter(
    (order) => order.order_status.toLowerCase() === "cancelled"
  );
  const totalRevenue = completedOrders.reduce(
    (sum, order) => sum + order.total_amount_pkr,
    0
  );
  const averageOrderValue =
    completedOrders.length > 0 ? totalRevenue / completedOrders.length : 0;

  const latestDate = data.sales.length
    ? data.sales.reduce(
        (latest, order) => (order.order_date > latest ? order.order_date : latest),
        data.sales[0].order_date
      )
    : null;

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">RESTAURANT PERFORMANCE</div>
          <h1>Business overview</h1>
          <p>
            A clear view of your restaurant's recorded business performance.
          </p>
        </div>
        <div className="date-context">
          <span>DATASET LATEST DATE</span>
          <strong>{latestDate ?? "—"}</strong>
        </div>
      </section>

      <div className="data-notice">
        <span className="status-dot online" />
        Live backend data · Historical dataset totals
      </div>

      <section className="metrics-grid">
        <MetricCard
          label="COMPLETED REVENUE"
          value={formatPkr(totalRevenue)}
          description="Sum of recorded completed orders"
          symbol="PKR"
          featured
        />
        <MetricCard
          label="COMPLETED ORDERS"
          value={completedOrders.length.toLocaleString()}
          description="Successfully completed orders"
          symbol="01"
        />
        <MetricCard
          label="AVERAGE ORDER VALUE"
          value={formatPkr(averageOrderValue)}
          description="Revenue divided by completed orders"
          symbol="02"
        />
        <MetricCard
          label="CUSTOMERS"
          value={data.customers.length.toLocaleString()}
          description="Recorded customer profiles"
          symbol="03"
        />
      </section>

      <section className="content-grid">
        <article className="panel sales-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">TRANSACTION OVERVIEW</div>
              <h2>Order activity</h2>
            </div>
            <span className="panel-tag">ALL RECORDED DATA</span>
          </div>

          <div className="activity-row">
            <div>
              <span className="activity-label">Completed orders</span>
              <strong>{completedOrders.length}</strong>
            </div>
            <div className="activity-track">
              <div
                className="activity-fill"
                style={{
                  width: `${
                    data.sales.length
                      ? (completedOrders.length / data.sales.length) * 100
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>

          <div className="activity-row">
            <div>
              <span className="activity-label">Cancelled orders</span>
              <strong>{cancelledOrders.length}</strong>
            </div>
            <div className="activity-track">
              <div
                className="activity-fill cancelled"
                style={{
                  width: `${
                    data.sales.length
                      ? (cancelledOrders.length / data.sales.length) * 100
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>

          <div className="panel-footnote">
            Based on {data.sales.length} recorded sales orders.
          </div>
        </article>

        <article className="panel inventory-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">BUSINESS INVENTORY</div>
              <h2>Restaurant records</h2>
            </div>
          </div>

          <div className="record-row">
            <span>Customer profiles</span>
            <strong>{data.customers.length}</strong>
          </div>
          <div className="record-row">
            <span>Menu items</span>
            <strong>{data.menu.length}</strong>
          </div>
          <div className="record-row">
            <span>Available menu items</span>
            <strong>{data.menu.filter((item) => item.is_available).length}</strong>
          </div>
          <div className="record-row">
            <span>Sales records</span>
            <strong>{data.sales.length}</strong>
          </div>
        </article>
      </section>

      <section className="panel transactions-panel">
        <div className="panel-heading">
          <div>
            <div className="eyebrow">RECENT RECORDS</div>
            <h2>Latest transactions</h2>
          </div>
          <span className="panel-tag">
            {Math.min(5, data.sales.length)} RECORDS
          </span>
        </div>

        {data.sales.length === 0 ? (
          <p className="empty-state">No sales records available.</p>
        ) : (
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>ORDER ID</th>
                  <th>DATE</th>
                  <th>CHANNEL</th>
                  <th>STATUS</th>
                  <th className="amount-cell">ORDER VALUE</th>
                </tr>
              </thead>
              <tbody>
                {[...data.sales]
                  .sort((a, b) => b.order_date.localeCompare(a.order_date))
                  .slice(0, 5)
                  .map((order) => (
                    <tr key={order.order_id}>
                      <td className="order-id">{order.order_id}</td>
                      <td>{order.order_date}</td>
                      <td>{formatChannel(order.channel)}</td>
                      <td>
                        <span
                          className={`order-status ${order.order_status.toLowerCase()}`}
                        >
                          {order.order_status}
                        </span>
                      </td>
                      <td className="amount-cell">
                        {formatPkr(order.total_amount_pkr)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
