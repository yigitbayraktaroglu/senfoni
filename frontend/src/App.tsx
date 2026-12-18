import { useEffect, useState } from "react";

type Health = { ok: boolean; mode: string };

export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json() as Promise<Health>)
      .then(setHealth)
      .catch(() => setError("API not reachable"));
  }, []);

  return (
    <main style={{ fontFamily: "system-ui", padding: 32, background: "#0d0b0a", color: "#f3e9dc", minHeight: "100vh" }}>
      <h1 style={{ margin: 0 }}>Senfoni</h1>
      <p style={{ opacity: 0.7 }}>Your agents, conducted.</p>
      <p>API: {error ?? (health ? `${health.mode} mode` : "checking…")}</p>
    </main>
  );
}
