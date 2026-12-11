"use client";

interface ToolGroupToggleProps {
  activeCount: number;
  totalCount: number;
  actionLabel: string;
  groupLabel: string;
  disabled?: boolean;
  onToggle: () => void;
}

/**
 * Compact group-level enable/disable switch with an active/total counter.
 * Supports three visual states: all off, partial (mixed), and all on.
 */
export function ToolGroupToggle({
  activeCount,
  totalCount,
  actionLabel,
  groupLabel,
  disabled = false,
  onToggle,
}: ToolGroupToggleProps) {
  const allEnabled = totalCount > 0 && activeCount === totalCount;
  const partial = activeCount > 0 && activeCount < totalCount;
  const state = allEnabled ? "on" : partial ? "mixed" : "off";

  return (
    <button
      type="button"
      className={`tool-group-toggle is-${state}`}
      disabled={disabled}
      aria-pressed={allEnabled ? true : partial ? "mixed" : false}
      aria-label={`${groupLabel}: ${actionLabel}`}
      title={actionLabel}
      onClick={onToggle}
    >
      <span className="tool-group-toggle-count" aria-hidden="true">
        {activeCount}/{totalCount}
      </span>
      <span className="tool-group-toggle-track" aria-hidden="true">
        <span className="tool-group-toggle-knob" />
      </span>
    </button>
  );
}
