import { ManualAdapter } from "./manual-adapter";
import { GenericTrackingUrlAdapter } from "./generic-adapter";
import { EditorialManagerAdapter } from "./editorial-manager-adapter";
import { ScholarOneAdapter } from "./scholarone-adapter";
import { SnappAdapter } from "./snapp-adapter";
import type { SubmissionTrackerAdapter } from "./types";

const manualAdapter = new ManualAdapter();
const adapters: SubmissionTrackerAdapter[] = [
  new EditorialManagerAdapter(),
  new SnappAdapter(),
  new ScholarOneAdapter(),
  new GenericTrackingUrlAdapter(),
  manualAdapter,
];

export function getAdapter(key: string): SubmissionTrackerAdapter {
  return adapters.find((adapter) => adapter.key === key) ?? manualAdapter;
}

export async function detectAdapter(url: URL) {
  const detections = await Promise.all(
    adapters.map(async (adapter) => ({ adapter, detection: await adapter.canHandle(url) })),
  );
  return detections.find(({ detection }) => detection.canHandle) ?? detections.at(-1)!;
}

export function listAdapters(): SubmissionTrackerAdapter[] {
  return [...adapters];
}
