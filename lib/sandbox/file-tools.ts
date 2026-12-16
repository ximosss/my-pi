import { constants } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { detectSupportedImageMimeTypeFromFile } from "../pi-sdk/env";
import {
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
} from "../pi-sdk/runtime";
import type {
  CreateAgentSessionFromServicesOptions,
  EditOperations,
  ReadOperations,
  WriteOperations,
} from "../pi-sdk/types";
import { assertCanReadPath, assertCanWritePath } from "./path-policy";
import type { SandboxPolicy } from "./types";

export function createSandboxedReadOperations(policy: SandboxPolicy): ReadOperations {
  return {
    async readFile(path) {
      assertCanReadPath(policy, path);
      return readFile(path);
    },
    async access(path) {
      assertCanReadPath(policy, path);
      await access(path, constants.R_OK);
    },
    async detectImageMimeType(path) {
      assertCanReadPath(policy, path);
      return detectSupportedImageMimeTypeFromFile(path);
    },
  };
}

export function createSandboxedWriteOperations(policy: SandboxPolicy): WriteOperations {
  return {
    async mkdir(path) {
      assertCanWritePath(policy, path);
      await mkdir(path, { recursive: true });
    },
    async writeFile(path, content) {
      assertCanWritePath(policy, path);
      await writeFile(path, content, "utf-8");
    },
  };
}

export function createSandboxedEditOperations(policy: SandboxPolicy): EditOperations {
  return {
    async access(path) {
      assertCanReadPath(policy, path);
      assertCanWritePath(policy, path);
      await access(path, constants.R_OK | constants.W_OK);
    },
    async readFile(path) {
      assertCanReadPath(policy, path);
      return readFile(path);
    },
    async writeFile(path, content) {
      assertCanWritePath(policy, path);
      await writeFile(path, content, "utf-8");
    },
  };
}

/** SDK built-ins with filesystem operations guarded at the final I/O boundary. */
export function createSandboxedFileToolDefinitions(
  cwd: string,
  policy: SandboxPolicy,
): NonNullable<CreateAgentSessionFromServicesOptions["customTools"]> {
  // ToolDefinition's renderer input is invariant, while the SDK's customTools
  // slot intentionally stores heterogeneous schemas.
  return [
    createReadToolDefinition(cwd, { operations: createSandboxedReadOperations(policy) }),
    createWriteToolDefinition(cwd, { operations: createSandboxedWriteOperations(policy) }),
    createEditToolDefinition(cwd, { operations: createSandboxedEditOperations(policy) }),
  ] as NonNullable<CreateAgentSessionFromServicesOptions["customTools"]>;
}
