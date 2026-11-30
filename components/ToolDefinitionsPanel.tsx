"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CORE_CODING_TOOL_NAMES,
  estimateToolSchemaChars,
  getToolSourceGroup,
  type ToolEntry,
} from "@/lib/tool-types";

type Translate = (key: string, params?: Record<string, string | number>) => string;

interface Props {
  loading: boolean;
  tools: ToolEntry[] | null;
  disabled?: boolean;
  onToolsChange?: (toolNames: string[] | null) => Promise<void> | void;
  translate: Translate;
}

interface ParameterField {
  name: string;
  type: string;
  description?: string;
  required: boolean;
  allowedValues?: string;
  defaultValue?: string;
}

interface ToolGroup {
  id: string;
  label: string;
  isBuiltIn: boolean;
  tools: ToolEntry[];
}

function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatSchemaType(schema: Record<string, unknown>): string {
  const variants = Array.isArray(schema.anyOf)
    ? schema.anyOf
    : Array.isArray(schema.oneOf)
      ? schema.oneOf
      : null;
  if (variants) {
    return variants
      .map((variant) =>
        variant && typeof variant === "object"
          ? formatSchemaType(variant as Record<string, unknown>)
          : "unknown",
      )
      .filter((value, index, values) => values.indexOf(value) === index)
      .join(" | ");
  }

  if (schema.const !== undefined) return formatValue(schema.const);
  if (Array.isArray(schema.enum) && schema.enum.length > 0 && schema.type === undefined) {
    return [...new Set(schema.enum.map((value) => (value === null ? "null" : typeof value)))].join(
      " | ",
    );
  }

  const rawType = schema.type;
  const type = Array.isArray(rawType)
    ? rawType.filter((value): value is string => typeof value === "string").join(" | ")
    : typeof rawType === "string"
      ? rawType
      : typeof schema.$ref === "string"
        ? (schema.$ref.split("/").pop() ?? "object")
        : "unknown";

  if (type === "array") {
    const items = schema.items;
    const itemType =
      items && typeof items === "object"
        ? formatSchemaType(items as Record<string, unknown>)
        : "unknown";
    return `${itemType}[]`;
  }
  return type;
}

export function getToolParameterFields(parameters?: Record<string, unknown>): ParameterField[] {
  if (!parameters || !parameters.properties || typeof parameters.properties !== "object") return [];
  const properties = parameters.properties as Record<string, unknown>;
  const required = new Set(
    Array.isArray(parameters.required)
      ? parameters.required.filter((value): value is string => typeof value === "string")
      : [],
  );

  return Object.entries(properties).map(([name, value]) => {
    const schema = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    return {
      name,
      type: formatSchemaType(schema),
      description: typeof schema.description === "string" ? schema.description : undefined,
      required: required.has(name),
      allowedValues: Array.isArray(schema.enum)
        ? schema.enum.map(formatValue).join(", ")
        : undefined,
      defaultValue: schema.default === undefined ? undefined : formatValue(schema.default),
    };
  });
}

function formatApproxTokens(chars: number): string {
  const tokens = Math.max(1, Math.round(chars / 4));
  if (tokens >= 1000) return `~${(tokens / 1000).toFixed(1)}k tok`;
  return `~${tokens} tok`;
}

function groupTools(tools: ToolEntry[]): ToolGroup[] {
  const byGroup = new Map<string, ToolGroup>();
  for (const tool of tools) {
    const fallback = getToolSourceGroup(tool.name, tool.sourceInfo);
    const id = tool.sourceGroupId ?? fallback.id;
    const label = tool.sourceGroup ?? fallback.label;
    const isBuiltIn = tool.isBuiltIn ?? fallback.isBuiltIn;
    const existing = byGroup.get(id);
    if (existing) {
      existing.tools.push(tool);
    } else {
      byGroup.set(id, { id, label, isBuiltIn, tools: [tool] });
    }
  }
  return [...byGroup.values()].sort((a, b) => {
    if (a.isBuiltIn !== b.isBuiltIn) return a.isBuiltIn ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
}

function EmptyState({ children }: { children: string }) {
  return <div className="tool-definitions-empty">{children}</div>;
}

export function ToolDefinitionsPanel({
  loading,
  tools,
  disabled = false,
  onToolsChange,
  translate,
}: Props) {
  const [selectedToolName, setSelectedToolName] = useState<string | null>(null);
  const groups = useMemo(() => (tools ? groupTools(tools) : []), [tools]);
  const activeTools = useMemo(() => tools?.filter((tool) => tool.active) ?? [], [tools]);
  const totalActiveSchemaChars = useMemo(
    () =>
      activeTools.reduce(
        (sum, tool) => sum + (tool.schemaChars ?? estimateToolSchemaChars(tool)),
        0,
      ),
    [activeTools],
  );

  useEffect(() => {
    setSelectedToolName((current) =>
      tools?.some((tool) => tool.name === current)
        ? current
        : (tools?.find((tool) => tool.active)?.name ?? tools?.[0]?.name ?? null),
    );
  }, [tools]);

  const selectedTool = tools?.find((tool) => tool.name === selectedToolName) ?? tools?.[0] ?? null;
  const fields = selectedTool ? getToolParameterFields(selectedTool.parameters) : [];
  const canEdit = Boolean(onToolsChange) && !disabled && Boolean(tools && tools.length > 0);

  const toggleTool = (toolName: string, nextActive: boolean) => {
    if (!canEdit || !tools || !onToolsChange) return;
    const activeNames = new Set(tools.filter((tool) => tool.active).map((tool) => tool.name));
    if (nextActive) activeNames.add(toolName);
    else activeNames.delete(toolName);
    void onToolsChange([...activeNames]);
  };

  const toggleGroup = (group: ToolGroup) => {
    if (!canEdit || !tools || !onToolsChange) return;
    const allEnabled = group.tools.every((tool) => tool.active);
    const activeNames = new Set(tools.filter((tool) => tool.active).map((tool) => tool.name));
    for (const tool of group.tools) {
      if (allEnabled) activeNames.delete(tool.name);
      else activeNames.add(tool.name);
    }
    void onToolsChange([...activeNames]);
  };

  const applyCoreCoding = () => {
    if (!canEdit || !tools || !onToolsChange) return;
    const registered = new Set(tools.map((tool) => tool.name));
    const core = CORE_CODING_TOOL_NAMES.filter((name) => registered.has(name));
    void onToolsChange([...core]);
  };

  const applyNone = () => {
    if (!canEdit || !onToolsChange) return;
    void onToolsChange([]);
  };

  const resetToDefault = () => {
    if (!canEdit || !onToolsChange) return;
    void onToolsChange(null);
  };

  return (
    <div className="tool-definitions-panel">
      <nav className="tool-definitions-sidebar" aria-label={translate("tools.title")}>
        {tools && tools.length > 0 && (
          <div className="tool-definitions-toolbar">
            <div className="tool-definitions-summary">
              <span>
                {translate("tools.activeCount", {
                  active: activeTools.length,
                  total: tools.length,
                })}
              </span>
              {activeTools.length > 0 && (
                <span className="tool-definitions-tokens">
                  {formatApproxTokens(totalActiveSchemaChars)}
                </span>
              )}
            </div>
            {canEdit && (
              <div className="tool-definitions-actions">
                <button type="button" onClick={applyCoreCoding}>
                  {translate("tools.coreCoding")}
                </button>
                <button type="button" onClick={applyNone}>
                  {translate("tools.disableAll")}
                </button>
                <button type="button" onClick={resetToDefault}>
                  {translate("tools.resetDefault")}
                </button>
              </div>
            )}
          </div>
        )}
        <div className="tool-definitions-list">
          {groups.length > 0 ? (
            groups.map((group) => {
              const groupActiveCount = group.tools.filter((tool) => tool.active).length;
              const allEnabled = groupActiveCount === group.tools.length;
              return (
                <div key={group.id} className="tool-definitions-group">
                  <div className="tool-definitions-group-header">
                    <span className="tool-definitions-group-label" title={group.label}>
                      {group.isBuiltIn ? translate("tools.builtInGroup") : group.label}
                    </span>
                    {canEdit ? (
                      <button
                        type="button"
                        className="tool-definitions-group-toggle"
                        onClick={() => toggleGroup(group)}
                      >
                        {allEnabled ? translate("tools.turnOff") : translate("tools.turnOn")}
                      </button>
                    ) : (
                      <span className="tool-definitions-group-count">
                        {groupActiveCount}/{group.tools.length}
                      </span>
                    )}
                  </div>
                  {group.tools.map((tool) => {
                    const selected = tool.name === selectedTool?.name;
                    return (
                      <div
                        key={tool.name}
                        className={`tool-definitions-item${selected ? " selected" : ""}${tool.active ? "" : " inactive"}`}
                      >
                        {onToolsChange && (
                          <input
                            type="checkbox"
                            className="tool-definitions-checkbox"
                            checked={tool.active}
                            disabled={disabled}
                            aria-label={tool.name}
                            onChange={(event) => toggleTool(tool.name, event.target.checked)}
                          />
                        )}
                        <button
                          type="button"
                          className="tool-definitions-select"
                          aria-pressed={selected}
                          onClick={() => setSelectedToolName(tool.name)}
                        >
                          <code>{tool.name}</code>
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            })
          ) : tools ? (
            <EmptyState>{translate("tools.noTools")}</EmptyState>
          ) : (
            <EmptyState>
              {loading ? translate("tools.loading") : translate("tools.load")}
            </EmptyState>
          )}
        </div>
      </nav>

      <section className="tool-definition-detail" aria-label={translate("tools.details")}>
        {selectedTool ? (
          <div className="tool-definition-scroll">
            <div className="tool-definition-header">
              <div className="tool-definition-header-title">
                <code>{selectedTool.name}</code>
                <span className={`tool-definition-badge${selectedTool.active ? " is-active" : ""}`}>
                  {translate(selectedTool.active ? "tools.enabled" : "tools.disabled")}
                </span>
                <span className="tool-definition-source-badge">
                  {selectedTool.isBuiltIn
                    ? translate("tools.builtInGroup")
                    : (selectedTool.sourceGroup ??
                      getToolSourceGroup(selectedTool.name, selectedTool.sourceInfo).label)}
                </span>
              </div>
              <span className="tool-definitions-tokens">
                {formatApproxTokens(
                  selectedTool.schemaChars ?? estimateToolSchemaChars(selectedTool),
                )}
              </span>
            </div>

            {selectedTool.description && (
              <section className="tool-definition-section">
                <div className="tool-definition-section-label">
                  {translate("tools.description")}
                </div>
                <div className="tool-definition-description">{selectedTool.description}</div>
              </section>
            )}

            <section className="tool-definition-section">
              <div className="tool-definition-section-label">
                <span>{translate("tools.parameters")}</span>
                <span>{translate("tools.parameterCount", { count: fields.length })}</span>
              </div>
              {fields.length > 0 ? (
                <div className="tool-definition-fields">
                  {fields.map((field) => (
                    <div className="tool-definition-field" key={field.name}>
                      <div className="tool-definition-field-name">
                        <code>{field.name}</code>
                        <span className={field.required ? "required" : undefined}>
                          {translate(field.required ? "tools.required" : "tools.optional")}
                        </span>
                      </div>
                      <div className="tool-definition-field-value">
                        <code className="tool-definition-type">{field.type}</code>
                        {field.description && <div>{field.description}</div>}
                        {field.allowedValues && (
                          <div className="tool-definition-meta">
                            {translate("tools.allowedValues")}: <code>{field.allowedValues}</code>
                          </div>
                        )}
                        {field.defaultValue !== undefined && (
                          <div className="tool-definition-meta">
                            {translate("tools.defaultValue")}: <code>{field.defaultValue}</code>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="tool-definition-no-parameters">
                  {translate("tools.noParameters")}
                </div>
              )}
            </section>

            {selectedTool.promptGuidelines && selectedTool.promptGuidelines.length > 0 && (
              <section className="tool-definition-section">
                <div className="tool-definition-section-label">{translate("tools.guidelines")}</div>
                <ul className="tool-definition-guidelines">
                  {selectedTool.promptGuidelines.map((guideline, index) => (
                    <li key={`${selectedTool.name}:${index}`}>{guideline}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        ) : (
          <EmptyState>
            {tools
              ? translate("tools.noTools")
              : loading
                ? translate("tools.loading")
                : translate("tools.load")}
          </EmptyState>
        )}
      </section>

      <style>{`
        .tool-definitions-panel {
          display: grid;
          grid-template-columns: clamp(160px, 30%, 260px) minmax(0, 1fr);
          height: min(600px, 75dvh);
          min-height: 240px;
          overflow: hidden;
          background: var(--bg-panel);
          border-bottom: 1px solid var(--border);
        }
        .tool-definitions-sidebar,
        .tool-definition-detail {
          display: flex;
          min-width: 0;
          min-height: 0;
          flex-direction: column;
        }
        .tool-definitions-sidebar {
          border-right: 1px solid var(--border);
          background: color-mix(in srgb, var(--bg-panel) 94%, var(--bg));
        }
        .tool-definitions-toolbar {
          display: flex;
          flex-direction: column;
          gap: 6px;
          padding: 8px 10px;
          border-bottom: 1px solid var(--border);
        }
        .tool-definitions-summary {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          font-size: 11px;
          color: var(--text-muted);
          font-weight: 600;
        }
        .tool-definitions-tokens {
          font-family: var(--font-mono);
          font-size: 10px;
          color: var(--text-dim);
          font-weight: 400;
          white-space: nowrap;
        }
        .tool-definitions-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 4px;
        }
        .tool-definitions-actions button {
          padding: 2px 7px;
          border: 1px solid var(--border);
          border-radius: 5px;
          background: var(--bg);
          color: var(--text-muted);
          font-size: 10px;
          cursor: pointer;
        }
        .tool-definitions-actions button:hover {
          background: var(--bg-hover);
          color: var(--text);
        }
        .tool-definitions-list,
        .tool-definition-scroll {
          min-height: 0;
          flex: 1;
          overflow: auto;
        }
        .tool-definitions-group-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          padding: 6px 10px 4px;
          border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
          background: color-mix(in srgb, var(--bg-panel) 88%, var(--bg));
        }
        .tool-definitions-group-label {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 10px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.03em;
          color: var(--text-dim);
        }
        .tool-definitions-group-toggle {
          border: none;
          background: transparent;
          color: var(--accent);
          font-size: 10px;
          cursor: pointer;
          padding: 0 2px;
          white-space: nowrap;
        }
        .tool-definitions-group-toggle:hover {
          text-decoration: underline;
        }
        .tool-definitions-group-count {
          font-size: 10px;
          color: var(--text-dim);
          font-family: var(--font-mono);
        }
        .tool-definitions-item {
          display: flex;
          width: 100%;
          min-height: 34px;
          align-items: center;
          gap: 6px;
          padding: 0 8px 0 10px;
          border-bottom: 1px solid var(--border);
          background: transparent;
          color: var(--text-muted);
        }
        .tool-definitions-item.inactive {
          opacity: 0.62;
        }
        .tool-definitions-item:hover {
          background: var(--bg-hover);
          color: var(--text);
        }
        .tool-definitions-item.selected {
          background: var(--bg-selected);
          box-shadow: inset 2px 0 0 var(--accent);
          color: var(--text);
          opacity: 1;
        }
        .tool-definitions-checkbox {
          flex-shrink: 0;
          cursor: pointer;
          accent-color: var(--accent);
        }
        .tool-definitions-select {
          display: flex;
          flex: 1;
          min-width: 0;
          align-items: center;
          padding: 7px 2px;
          border: none;
          background: transparent;
          color: inherit;
          cursor: pointer;
          text-align: left;
        }
        .tool-definitions-select code {
          max-width: 100%;
          color: inherit;
          font-size: 11px;
          font-weight: 600;
          overflow-wrap: anywhere;
        }
        .tool-definition-scroll {
          padding: 14px 16px 20px;
        }
        .tool-definition-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 14px;
          padding-bottom: 10px;
          border-bottom: 1px solid var(--border);
        }
        .tool-definition-header-title {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
          min-width: 0;
        }
        .tool-definition-header-title code {
          font-size: 13px;
          font-weight: 600;
          color: var(--text);
        }
        .tool-definition-badge,
        .tool-definition-source-badge {
          padding: 1px 6px;
          border-radius: 999px;
          font-size: 10px;
          font-weight: 500;
          border: 1px solid var(--border);
          color: var(--text-dim);
          background: var(--bg);
        }
        .tool-definition-badge.is-active {
          border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
          color: var(--accent);
        }
        .tool-definition-section + .tool-definition-section {
          margin-top: 18px;
        }
        .tool-definition-section-label {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 7px;
          color: var(--text-dim);
          font-size: 11px;
          font-weight: 600;
        }
        .tool-definition-section-label > span:last-child {
          font-weight: 400;
          white-space: nowrap;
        }
        .tool-definition-description {
          color: var(--text-muted);
          font-size: 12px;
          line-height: 1.55;
          overflow-wrap: anywhere;
          white-space: pre-wrap;
        }
        .tool-definition-fields {
          border-top: 1px solid var(--border);
        }
        .tool-definition-field {
          display: grid;
          grid-template-columns: minmax(88px, 0.75fr) minmax(0, 1.5fr);
          gap: 12px;
          padding: 9px 0;
          border-bottom: 1px solid var(--border);
          font-size: 11px;
          line-height: 1.45;
        }
        .tool-definition-field-name {
          display: flex;
          min-width: 0;
          flex-direction: column;
          gap: 3px;
          color: var(--text);
        }
        .tool-definition-field-name code {
          overflow-wrap: anywhere;
        }
        .tool-definition-field-name span {
          color: var(--text-dim);
          font-size: 10px;
        }
        .tool-definition-field-name span.required {
          color: var(--accent);
        }
        .tool-definition-field-value {
          min-width: 0;
          color: var(--text-muted);
          overflow-wrap: anywhere;
        }
        .tool-definition-type {
          display: block;
          margin-bottom: 3px;
          color: var(--text);
        }
        .tool-definition-meta {
          margin-top: 4px;
          color: var(--text-dim);
        }
        .tool-definition-meta code {
          color: var(--text-muted);
        }
        .tool-definition-no-parameters {
          padding: 2px 0 10px;
          color: var(--text-dim);
          font-size: 11px;
        }
        .tool-definition-guidelines {
          margin: 0;
          padding-left: 18px;
          color: var(--text-muted);
          font-size: 11px;
          line-height: 1.5;
        }
        .tool-definitions-empty {
          padding: 14px 12px;
          color: var(--text-muted);
          font-size: 12px;
          font-style: italic;
          overflow-wrap: anywhere;
        }
        @media (max-width: 640px) {
          .tool-definitions-panel {
            grid-template-columns: 148px minmax(0, 1fr);
          }
          .tool-definition-scroll {
            padding: 12px;
          }
          .tool-definition-field {
            grid-template-columns: minmax(74px, 0.7fr) minmax(0, 1.3fr);
            gap: 9px;
          }
        }
      `}</style>
    </div>
  );
}
