"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";

type ConfigButtonVariant = "primary" | "secondary" | "danger" | "ghost";
type ConfigButtonSize = "small" | "default";
type ConfigBadgeVariant = "default" | "accent" | "project" | "success" | "warning" | "danger";
type ConfigBannerTone = "info" | "warning" | "danger" | "success";

export interface ConfigSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface ConfigPanelShellProps {
  embedded: boolean;
  title: string;
  subtitle?: string;
  closeLabel?: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  height?: string;
}

export function ConfigPanelShell({
  embedded,
  title,
  subtitle,
  closeLabel = "Close",
  onClose,
  children,
  width = 900,
  height = "78vh",
}: ConfigPanelShellProps) {
  const panelStyle = embedded
    ? undefined
    : ({
        "--config-panel-width": `${width}px`,
        "--config-panel-height": height,
      } as CSSProperties);

  return (
    <div
      role={embedded ? undefined : "dialog"}
      aria-modal={embedded ? undefined : "true"}
      aria-label={title}
      className={`config-panel-root ${embedded ? "is-embedded" : "is-modal"}`}
      onClick={(event) => {
        if (!embedded && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="config-panel-surface" style={panelStyle}>
        {!embedded && (
          <div className="config-panel-header">
            <strong className="config-panel-title">{title}</strong>
            {subtitle && (
              <code className="config-panel-subtitle" title={subtitle}>
                {subtitle}
              </code>
            )}
            <button
              type="button"
              className="config-close-button"
              onClick={onClose}
              title={closeLabel}
              aria-label={closeLabel}
            >
              ×
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function ConfigSplitView({ children }: { children: ReactNode }) {
  return <div className="config-split-view">{children}</div>;
}

export function ConfigSidebar({ children }: { children: ReactNode }) {
  return <aside className="config-sidebar">{children}</aside>;
}

export function ConfigSidebarHeader({
  title,
  actions,
  children,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="config-sidebar-header">
      {(title || actions) && (
        <div className="config-sidebar-header-row">
          {title && <span className="config-sidebar-header-title">{title}</span>}
          {actions && <div className="config-sidebar-header-actions">{actions}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

export function ConfigSidebarIconButton({
  active,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      aria-pressed={active}
      className={["config-sidebar-icon-button", className].filter(Boolean).join(" ")}
    >
      {children}
    </button>
  );
}

export function ConfigSidebarList({ children }: { children: ReactNode }) {
  return <div className="config-sidebar-list">{children}</div>;
}

export function ConfigSidebarGroupLabel({ children }: { children: ReactNode }) {
  return <div className="config-sidebar-group-label">{children}</div>;
}

export function ConfigSidebarItem({
  active = false,
  multiline = false,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; multiline?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      aria-current={active ? "page" : undefined}
      className={[
        "config-sidebar-item",
        multiline ? "is-multiline" : "",
        className,
      ].filter(Boolean).join(" ")}
    >
      {children}
    </button>
  );
}

export function ConfigSidebarText({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      {...props}
      className={["config-sidebar-text", className].filter(Boolean).join(" ")}
    />
  );
}

export function ConfigDetailStack({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={["config-detail-stack", className].filter(Boolean).join(" ")}
    />
  );
}

export function ConfigDetailHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={["config-detail-header", className].filter(Boolean).join(" ")}
    />
  );
}

export function ConfigDetailHeaderInfo({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={["config-detail-header-info", className].filter(Boolean).join(" ")}
    />
  );
}

export function ConfigDetailActions({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={["config-detail-actions", className].filter(Boolean).join(" ")}
    />
  );
}

export function ConfigDetailTitle({ children }: { children: ReactNode }) {
  return <div className="config-detail-title">{children}</div>;
}

export function ConfigSectionTitle({ children }: { children: ReactNode }) {
  return <div className="config-section-title">{children}</div>;
}

export function ConfigField({ label, children, style }: { label: ReactNode; children: ReactNode; style?: CSSProperties }) {
  return (
    <div className="config-field" style={style}>
      <span className="config-field-label">{label}</span>
      {children}
    </div>
  );
}

export function ConfigEmptyState({ children }: { children: ReactNode }) {
  return <div className="config-empty-state">{children}</div>;
}

export function ConfigDetail({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={["config-detail", className].filter(Boolean).join(" ")} style={style}>
      {children}
    </div>
  );
}

export function ConfigFooter({ status, children }: { status?: ReactNode; children?: ReactNode }) {
  return (
    <footer className="config-footer">
      <div className="config-footer-status">{status}</div>
      <div className="config-footer-actions">{children}</div>
    </footer>
  );
}

export function ConfigButton({
  variant = "secondary",
  size = "default",
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: React.Ref<HTMLButtonElement>; variant?: ConfigButtonVariant; size?: ConfigButtonSize }) {
  return (
    <button
      type="button"
      {...props}
      className={[
        "config-button",
        `config-button-${variant}`,
        `config-button-${size}`,
        className,
      ].filter(Boolean).join(" ")}
    >
      {children}
    </button>
  );
}

export function ConfigSelect({ value, options, onChange, label, className = "", disabled = false }: {
  value: string;
  options: ConfigSelectOption[];
  onChange: (value: string) => void;
  label: string;
  className?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selected = options.find((option) => option.value === value);

  const close = (restoreFocus = false) => {
    if (restoreFocus) triggerRef.current?.focus();
    setOpen(false);
  };

  useLayoutEffect(() => {
    if (!open || disabled) return;
    const menu = menuRef.current!;
    const trigger = triggerRef.current!;
    menu.showPopover();
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const width = Math.min(Math.max(rect.width, 150), window.innerWidth - 24);
      menu.style.width = `${width}px`;
      const upwards = below < Math.min(220, menu.scrollHeight + 2) && above > below;
      const room = Math.min(220, upwards ? above : below);
      menu.style.left = `${Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12))}px`;
      menu.style.maxHeight = `${Math.max(0, room)}px`;
      menu.style.top = upwards ? "auto" : `${rect.bottom + 4}px`;
      menu.style.bottom = upwards ? `${window.innerHeight - rect.top + 4}px` : "auto";
    };
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    place();
    const current = menu.querySelector<HTMLButtonElement>('[aria-selected="true"]:not(:disabled)')
      ?? menu.querySelector<HTMLButtonElement>('button:not(:disabled)');
    current?.focus({ preventScroll: true });
    current?.scrollIntoView({ block: "nearest" });
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      menu.hidePopover();
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, disabled]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div
      ref={rootRef}
      className={["config-select", className].filter(Boolean).join(" ")}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        const { key } = event;
        if (key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          close(true);
        } else if (key === "ArrowDown" || key === "ArrowUp" || (open && (key === "Home" || key === "End"))) {
          event.preventDefault();
          if (!open) {
            setOpen(true);
            return;
          }
          const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = key === "Home" ? 0 : key === "End" ? items.length - 1
            : key === "ArrowDown" ? Math.min(index + 1, items.length - 1) : Math.max(0, index - 1);
          items[next]?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="config-select-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open && !disabled}
        aria-controls={open && !disabled ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{selected?.label ?? label}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
      </button>
      {open && !disabled && (
        <div ref={menuRef} id={menuId} popover="manual" className="config-select-menu" role="listbox" aria-label={label}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={option.value === value}
              disabled={option.disabled}
              onClick={() => { close(true); onChange(option.value); }}
            >
              <span>{option.label}</span>
              {option.value === value && <span className="config-select-check" aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ConfigConfirmDialog({ title, description, cancelLabel, confirmLabel, busy, error, onCancel, onConfirm }: {
  title: string;
  description: string;
  cancelLabel: string;
  confirmLabel: string;
  busy: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      dialog.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="config-confirm-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      aria-busy={busy || undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onCancel();
      }}
    >
      <h3 id={titleId}>{title}</h3>
      <p id={descriptionId}>{description}</p>
      {error && <p className="config-status-error" role="alert">{error}</p>}
      <div className="config-confirm-actions">
        <ConfigButton ref={cancelRef} variant="secondary" disabled={busy} onClick={onCancel}>{cancelLabel}</ConfigButton>
        <ConfigButton variant="danger" disabled={busy} onClick={onConfirm}>{confirmLabel}</ConfigButton>
      </div>
    </dialog>
  );
}

export function ConfigSwitch({ checked, disabled = false, loading = false, label, onChange }: { checked: boolean; disabled?: boolean; loading?: boolean; label: string; onChange: (checked: boolean) => void }) {
  const inactive = disabled || loading;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-busy={loading || undefined}
      aria-label={label}
      title={label}
      disabled={inactive}
      className={`config-switch${loading ? " is-loading" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="config-switch-knob" aria-hidden="true" />
    </button>
  );
}

export function ConfigListAction({ active = false, children, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <div className="config-list-action">
      <button
        type="button"
        {...props}
        aria-current={active ? "page" : undefined}
        className={["config-list-action-button", className].filter(Boolean).join(" ")}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        {children}
      </button>
    </div>
  );
}

export function ConfigStatusDot({ active, color }: { active?: boolean; color?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`config-status-dot${active ? " is-active" : active === false ? " is-inactive" : ""}`}
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}


export function ConfigDisclosure({ label, children }: { label: string; children: ReactNode }) {
  return <ConfigCollapsible label={label}>{children}</ConfigCollapsible>;
}

export function ConfigInput({
  mono = false,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  return (
    <input
      {...props}
      className={["config-input", mono ? "is-mono" : "", className].filter(Boolean).join(" ")}
    />
  );
}

export function ConfigTextarea({
  mono = false,
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }) {
  return (
    <textarea
      {...props}
      className={["config-textarea", mono ? "is-mono" : "", className].filter(Boolean).join(" ")}
    />
  );
}

export function ConfigBadge({
  variant = "default",
  className,
  children,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { variant?: ConfigBadgeVariant }) {
  return (
    <span
      {...props}
      className={[
        "config-badge",
        variant !== "default" ? `is-${variant}` : "",
        className,
      ].filter(Boolean).join(" ")}
    >
      {children}
    </span>
  );
}

export function ConfigBanner({
  tone = "info",
  action,
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & { tone?: ConfigBannerTone; action?: ReactNode }) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      {...props}
      className={[
        "config-banner",
        tone !== "info" ? `is-${tone}` : "",
        action ? "has-action" : "",
        className,
      ].filter(Boolean).join(" ")}
    >
      <div className="config-banner-body">{children}</div>
      {action && <div className="config-banner-action">{action}</div>}
    </div>
  );
}

export function ConfigSaveBar({
  visible = true,
  status,
  children,
}: {
  visible?: boolean;
  status?: ReactNode;
  children?: ReactNode;
}) {
  if (!visible && !status) return null;
  return (
    <footer className="config-save-bar">
      <div className="config-footer-status">{status}</div>
      <div className="config-footer-actions">{children}</div>
    </footer>
  );
}

export function ConfigSectionCard({
  title,
  action,
  className,
  children,
}: {
  title?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={["config-section-card", className].filter(Boolean).join(" ")}>
      {(title || action) && (
        <div className="config-section-card-header">
          {title && <h4 className="config-section-card-title">{title}</h4>}
          {action && <div className="config-section-card-action">{action}</div>}
        </div>
      )}
      <div className="config-section-card-body">{children}</div>
    </section>
  );
}

export function ConfigCollapsible({
  label,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  children,
}: {
  label: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isOpen = controlledOpen ?? uncontrolledOpen;
  const toggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  return (
    <div className={`config-collapsible${isOpen ? " is-open" : ""}`}>
      <button
        type="button"
        className="config-collapsible-trigger"
        aria-expanded={isOpen}
        onClick={toggle}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="config-collapsible-chevron"
          aria-hidden="true"
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
        <span>{label}</span>
      </button>
      {isOpen && <div className="config-collapsible-body">{children}</div>}
    </div>
  );
}

export interface ConfigSegmentedOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
  title?: string;
}

export function ConfigSegmented<T extends string>({
  value,
  options,
  onChange,
  fullWidth = false,
  ariaLabel,
  className,
}: {
  value: T;
  options: readonly ConfigSegmentedOption<T>[];
  onChange: (value: T) => void;
  fullWidth?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={["config-segmented", fullWidth ? "is-full" : "", className].filter(Boolean).join(" ")}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="config-segmented-option"
          aria-pressed={value === option.value}
          disabled={option.disabled}
          title={option.title}
          onClick={() => {
            if (!option.disabled) onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function ConfigCheckbox({
  checked,
  disabled = false,
  label,
  onChange,
  className,
}: {
  checked: boolean;
  disabled?: boolean;
  label: ReactNode;
  onChange: (checked: boolean) => void;
  className?: string;
}) {
  return (
    <label className={["config-check-label", disabled ? "is-disabled" : "", className].filter(Boolean).join(" ")}>
      <input
        type="checkbox"
        className="config-checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

export function ConfigHint({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return <span {...props} className={["config-hint", className].filter(Boolean).join(" ")} />;
}
