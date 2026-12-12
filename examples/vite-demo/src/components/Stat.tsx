interface StatProps {
  label: string;
  hint: string;
  value: string;
}

export function Stat({ label, hint, value }: StatProps) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-hint">{hint}</div>
    </div>
  );
}
