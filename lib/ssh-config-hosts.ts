import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export function listSshConfigHosts(configPath = join(homedir(), ".ssh", "config")): string[] {
  if (!existsSync(configPath)) return [];
  const hosts = new Set<string>();
  for (const line of readFileSync(configPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*Host\s+(.+?)\s*(?:#.*)?$/i);
    if (!match) continue;
    for (const token of match[1].split(/\s+/)) {
      if (!token || token.startsWith("!") || /[*?]/.test(token)) continue;
      hosts.add(token);
    }
  }
  return [...hosts].sort((a, b) => a.localeCompare(b));
}
