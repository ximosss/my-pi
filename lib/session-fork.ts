import { readFileSync } from "fs";
import { writePrivateFileAtomicSync } from "./atomic-file";

/** Rewrite only a newly-created fork's immutable session header before opening it. */
export function replaceForkedSessionCwd(filePath: string, cwd: string): void {
  const contents = readFileSync(filePath, "utf8");
  const newline = contents.indexOf("\n");
  const firstLine = newline >= 0 ? contents.slice(0, newline) : contents;
  const header = JSON.parse(firstLine) as { type?: unknown; cwd?: unknown };
  if (header.type !== "session") throw new Error("Forked session has an invalid header");
  header.cwd = cwd;
  const rest = newline >= 0 ? contents.slice(newline) : "\n";
  writePrivateFileAtomicSync(filePath, `${JSON.stringify(header)}${rest}`);
}
