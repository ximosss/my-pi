import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve, join, isAbsolute, sep } from "node:path";

export interface CodexDocumentsInstallation {
  schemaVersion: 1;
  version: string;
  root: string;
  runtimeRoot: string;
  node: string;
  python: string;
  nodeModules: string;
  toolBin: string;
  skillPaths: string[];
}

/** Explicit, local-only import. Nothing is discovered from Codex credentials. */
export function getCodexDocumentsInstallation(
  directory = process.env.MY_PI_CODEX_DOCUMENTS_DIR ?? resolve(process.cwd(), ".local/codex-documents"),
): CodexDocumentsInstallation | null {
  try {
    const root = realpathSync(directory);
    const value = JSON.parse(readFileSync(join(root, "installation.json"), "utf8"));
    if (value.schemaVersion !== 1 || typeof value.version !== "string") return null;
    const fields = ["runtimeRoot", "node", "python", "nodeModules", "toolBin"] as const;
    if (fields.some((key) => typeof value[key] !== "string" || !isAbsolute(value[key]) || !existsSync(value[key]))) return null;
    const runtime = JSON.parse(readFileSync(join(value.runtimeRoot, "runtime.json"), "utf8"));
    if (runtime.bundleVersion !== value.version || runtime.targetPlatform !== process.platform || runtime.targetArch !== process.arch) return null;
    if (!Array.isArray(value.skillPaths) || value.skillPaths.length !== 3) return null;
    const skillPaths: string[] = [];
    for (const skill of value.skillPaths) {
      if (typeof skill !== "string") return null;
      const target = realpathSync(join(root, skill));
      if (!target.startsWith(root + sep) || !existsSync(join(target, "SKILL.md"))) return null;
      skillPaths.push(target);
    }
    return { ...value, root, skillPaths };
  } catch {
    return null;
  }
}

export function codexDocumentSkillOptions(): { additionalSkillPaths?: string[] } {
  const installation = getCodexDocumentsInstallation();
  return installation ? { additionalSkillPaths: installation.skillPaths } : {};
}

/** Exact read-only tooling paths; never expose the runtime's parent or Codex home. */
export function codexDocumentProtectedPaths(): { path: string; directory: boolean }[] {
  const installation = getCodexDocumentsInstallation();
  if (!installation) return [];
  return [
    { path: installation.root, directory: true },
    { path: realpathSync(join(installation.runtimeRoot, "dependencies")), directory: true },
    // The sandboxed adapter rechecks this descriptor to detect a runtime update.
    { path: realpathSync(join(installation.runtimeRoot, "runtime.json")), directory: false },
  ];
}

export function codexDocumentReadRoots(): string[] {
  return codexDocumentProtectedPaths().map(({ path }) => path);
}
