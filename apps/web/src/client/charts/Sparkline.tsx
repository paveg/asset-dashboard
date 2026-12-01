const W = 1100;
const TOP = 20;
const BOTTOM = 200;

// A bare trend line over equally spaced points, scaled to their own range.
export function Sparkline({
  values,
  label,
  className,
}: {
  values: number[];
  label: string;
  className: string;
}) {
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const step = values.length > 1 ? W / (values.length - 1) : 0;
  const points = values.map(
    (value, index) => `${index * step},${BOTTOM - ((value - low) / span) * (BOTTOM - TOP)}`,
  );
  return (
    <svg
      viewBox={`0 0 ${W} 220`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      className={`block w-full ${className}`}
    >
      <polyline
        points={points.join(" ")}
        fill="none"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
        className="stroke-accent"
      />
    </svg>
  );
}
