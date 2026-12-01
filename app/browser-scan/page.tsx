"use client";

import { useEffect, useState } from "react";

type ScanState = { tone: "working" | "success" | "error"; title: string; message: string };

export default function BrowserScanPage() {
  const [state, setState] = useState<ScanState>({
    tone: "working",
    title: "Reading the journal page",
    message: "The visible submission details are being matched to your private tracker.",
  });

  useEffect(() => {
    let cancelled = false;
    async function importScan() {
      try {
        const encoded = window.location.hash.slice(1);
        if (!encoded) throw new Error("No scan data was received. Run the scanner from the signed-in journal page.");
        if (encoded.length > 500_000) throw new Error("The journal page scan is too large. Open only the submission list or detail page and try again.");
        const scan = JSON.parse(decodeURIComponent(encoded)) as unknown;
        window.history.replaceState({}, "", window.location.pathname);
        const response = await fetch("/api/actions", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ action: "importBrowserScan", scan }),
        });
        const payload = await response.json() as { error?: string; result?: { message?: string } };
        if (!response.ok) throw new Error(payload.error ?? "The journal page could not be imported.");
        if (!cancelled) setState({
          tone: "success",
          title: "Submission tracker updated",
          message: payload.result?.message ?? "The visible journal status and date were saved.",
        });
      } catch (error) {
        if (!cancelled) setState({
          tone: "error",
          title: "This page could not be scanned",
          message: error instanceof Error ? error.message : "The journal page could not be imported.",
        });
      }
    }
    void importScan();
    return () => { cancelled = true; };
  }, []);

  return <main className="browser-scan-page">
    <section className={`browser-scan-card ${state.tone}`}>
      <div className="browser-scan-icon" aria-hidden="true">{state.tone === "working" ? "↻" : state.tone === "success" ? "✓" : "!"}</div>
      <p className="eyebrow">BROWSER-VERIFIED JOURNAL SCAN</p>
      <h1>{state.title}</h1>
      <p>{state.message}</p>
      {state.tone === "working" ? <span className="browser-scan-progress" /> : <button className="button primary" onClick={() => { window.location.href = "/"; }}>Open submission dashboard</button>}
      <small>No journal password, login cookie, or full page HTML is saved.</small>
    </section>
  </main>;
}
