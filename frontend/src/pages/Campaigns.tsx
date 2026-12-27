import type { DashboardData } from "../types";
import { formatChannel, formatPkr } from "../utils/format";

interface CampaignsProps {
  data: DashboardData;
}

export function Campaigns({ data }: CampaignsProps) {
  const rules = data.campaignRules;

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">MERCHANT GUARDRAILS</div>
          <h1>Campaigns</h1>
          <p>
            Campaign comparison, approval, rejection, and constraint-update workflows
            will be connected in Frontend Stage 3.
          </p>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <div className="eyebrow">ACTIVE BASELINE RULES</div>
            <h2>Configured constraints</h2>
          </div>
          <span className="panel-tag">GET /api/campaign-rules</span>
        </div>

        <div className="record-row">
          <span>Monthly discount budget limit</span>
          <strong>{formatPkr(rules.monthly_budget_pkr)}</strong>
        </div>
        <div className="record-row">
          <span>Maximum discount percentage</span>
          <strong>{rules.max_discount_pct}%</strong>
        </div>
        <div className="record-row">
          <span>Minimum contribution margin</span>
          <strong>{rules.min_profit_margin_pct}%</strong>
        </div>
        <div className="record-row">
          <span>Allowed campaign channels</span>
          <strong>{rules.allowed_campaign_channels.map(formatChannel).join(", ")}</strong>
        </div>
        <div className="record-row">
          <span>Excluded days</span>
          <strong>{rules.excluded_days.join(", ") || "None"}</strong>
        </div>
      </section>
    </>
  );
}
