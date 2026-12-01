import path from "node:path";

export type DesktopEditionIdentity = {
  edition: "standard" | "test";
  productName: "Submission Manager" | "Submission Manager Test Edition";
  includesGuidedSample: boolean;
};

/**
 * Electron's app.getName() reads the internal package name, which can differ
 * from the macOS bundle/product name supplied by electron-builder. The actual
 * packaged executable is therefore the reliable edition boundary.
 */
export function desktopEditionIdentity(isPackaged: boolean, executablePath: string): DesktopEditionIdentity {
  const executableName = path.basename(executablePath);
  const isTest = isPackaged && /\bTest Edition\b/i.test(executableName);
  return isTest
    ? { edition: "test", productName: "Submission Manager Test Edition", includesGuidedSample: true }
    : { edition: "standard", productName: "Submission Manager", includesGuidedSample: false };
}
