export function formatReadDuration(milliseconds: number) {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${String(minutes).padStart(2, "0")}:${rest}`;
}

// Measure only observed transfer progress; connection and verification have no known duration.
export function estimateReadRemaining(first: { time: number; percent: number } | null, percent: number, now: number) {
  if (!first || percent >= 100 || percent <= first.percent || now - first.time < 2000) return null;
  return Math.max(1000, (now - first.time) / (percent - first.percent) * (100 - percent));
}
