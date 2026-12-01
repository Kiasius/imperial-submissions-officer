import type { DesktopBridge } from "../shared/types";

declare global {
  interface Window { submissionManager?: DesktopBridge; }
}

export {};

