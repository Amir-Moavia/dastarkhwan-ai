interface MetricCardProps {
  label: string;
  value: string;
  description: string;
  symbol?: string;
  featured?: boolean;
  tone?: "default" | "positive" | "negative";
}

export function MetricCard({
  label,
  value,
  description,
  symbol,
  featured = false,
  tone = "default",
}: MetricCardProps) {
  const toneClass =
    tone === "positive" ? "tone-positive" : tone === "negative" ? "tone-negative" : "";
  return (
    <article className={`metric-card ${featured ? "featured" : ""}`}>
      <div className="metric-top">
        <span>{label}</span>
        {symbol && <span className="metric-symbol">{symbol}</span>}
      </div>
      <div className={`metric-value ${toneClass}`}>{value}</div>
      <div className="metric-description">{description}</div>
    </article>
  );
}
