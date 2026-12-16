import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  detectSupportedImageMimeTypeFromFile,
  getAgentDir,
  getPackageDir,
  getShellConfig,
  hasTrustRequiringProjectResources,
  parseFrontmatter,
  ProjectTrustStore,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";

/**
 * Pi SDK environment, settings, trust, and package-path adapter.
 *
 * Centralizes low-level SDK environment helpers so callers never import
 * `@earendil-works/pi-coding-agent` directly.
 */

export {
  detectSupportedImageMimeTypeFromFile,
  getAgentDir,
  getPackageDir,
  getShellConfig,
  hasTrustRequiringProjectResources,
  parseFrontmatter,
  ProjectTrustStore,
  SettingsManager,
};

export function getPiPackageDir(): string | null {
  try {
    return getPackageDir();
  } catch {
    return null;
  }
}

export async function resolvePiCliPath(): Promise<string | null> {
  const candidates = new Set<string>();
  const packageDir = getPiPackageDir();

  if (packageDir) {
    candidates.add(join(packageDir, "dist", "cli.js"));
  }

  try {
    const resolver = (
      import.meta as ImportMeta & {
        resolve?: (specifier: string) => string | Promise<string>;
      }
    ).resolve;
    if (typeof resolver === "function") {
      const indexUrl = await resolver("@earendil-works/pi-coding-agent");
      candidates.add(join(dirname(fileURLToPath(indexUrl)), "cli.js"));
    }
  } catch {
    // Next.js production bundles can strip import.meta.resolve.
  }

  candidates.add(
    join(process.cwd(), "node_modules", "@earendil-works", "pi-coding-agent", "dist", "cli.js"),
  );

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

type ExportHtmlModule = {
  exportFromFile: (inputPath: string, outputPath: string) => Promise<string>;
};

export async function exportSessionHtmlFromFile(
  filePath: string,
  outputPath: string,
): Promise<string> {
  const packageDir = getPiPackageDir();
  if (!packageDir) throw new Error("pi CLI not found");

  const exporterUrl = pathToFileURL(
    join(packageDir, "dist", "core", "export-html", "index.js"),
  ).href;
  const { exportFromFile } = (await import(
    /* webpackIgnore: true */ exporterUrl
  )) as ExportHtmlModule;
  return exportFromFile(filePath, outputPath);
}
