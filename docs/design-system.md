# My pi Frontend Design System

This specification defines the visual language, semantic tokens, layout grammar, and component contracts for My pi, with particular emphasis on Settings and configuration surfaces.

All new and updated UI must conform to these tokens and primitives rather than introducing ad-hoc pixel values, hardcoded hex colors, or one-off inline styles.

---

## 1. Design Principles

1. **Compact Workbench Density**: My pi is a developer workbench. Controls are crisp and information-dense (`28px`–`34px` control heights, `12px` UI body, `14px` chat reading body) without feeling cramped.
2. **Theme-First Semantics**: Every color, surface, border, status indicator, and shadow flows from CSS custom properties that adapt across all five palettes (`light`, `dark`, `mist`, `rose`, `pine`).
3. **Accessible by Construction**:
   - All foreground tokens (`--text`, `--text-muted`, `--text-dim`, `--accent`, `--status-*`) must meet **WCAG AA (>= 4.5:1)** contrast against primary and elevated surfaces.
   - Every interactive control must have a visible `:focus-visible` indicator using `--focus-ring` / `--accent`. Never strip `outline: none` without a replacement focus style.
   - Respect `prefers-reduced-motion: reduce`.
4. **Stylesheet-Owned Presentation**: Static layout, hover, active, disabled, and focus states belong in CSS (`app/globals.css`, `app/settings.css`), not inline React `style={{ ... }}` or JS `onMouseEnter`/`onMouseLeave` handlers.

---

## 2. Design Tokens

Defined in `app/globals.css` under `:root` and themed in `[data-theme="light" | "dark" | "mist" | "rose" | "pine"]`.

### 2.1 Surfaces, Text & Borders

| Token               | Role                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `--bg`              | Primary canvas (chat area, detail pane, active tab)                                             |
| `--bg-panel`        | Secondary elevated surface (sidebars, cards, toolbars, modal headers/footers)                   |
| `--bg-hover`        | Interactive hover surface                                                                       |
| `--bg-selected`     | Active/selected row, pill, or toggle track                                                      |
| `--bg-subtle`       | Low-contrast zebra striping, inline code, subtle fill                                           |
| `--border`          | Default hairline divider and control border                                                     |
| `--border-subtle`   | Soft internal divider (`color-mix(in srgb, var(--border) 68%, transparent)`)                    |
| `--border-strong`   | Emphasized hover/focus border (`color-mix(in srgb, var(--border) 60%, var(--text-muted))`)      |
| `--text`            | Primary text                                                                                    |
| `--text-muted`      | Secondary labels, descriptions, inactive icons                                                  |
| `--text-dim`        | Tertiary metadata, placeholders, timestamps, uppercase group headings                           |
| `--accent`          | Primary action fill, active indicator, links                                                    |
| `--accent-hover`    | Primary action hover fill                                                                       |
| `--accent-contrast` | Foreground on `--accent` / `--accent-hover`                                                     |
| `--accent-subtle`   | Soft accent tint for active badges/pills (`color-mix(in srgb, var(--accent) 12%, transparent)`) |

### 2.2 Semantic Status Colors

Every theme defines WCAG AA-compliant semantic status tokens:

| Token                    | Role                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------- |
| `--status-success`       | Connected, up-to-date, saved, completed                                            |
| `--status-warning`       | Needs reload, connecting, partial draft, caution                                   |
| `--status-danger`        | Error, destructive action, failed state                                            |
| `--status-info`          | Informational / project-scoped highlight                                           |
| `--status-danger-bg`     | Subtle danger fill (`color-mix(in srgb, var(--status-danger) 8%, transparent)`)    |
| `--status-danger-border` | Danger border (`color-mix(in srgb, var(--status-danger) 38%, var(--border))`)      |
| `--status-warning-bg`    | Subtle warning fill (`color-mix(in srgb, var(--status-warning) 10%, transparent)`) |
| `--status-success-bg`    | Subtle success fill (`color-mix(in srgb, var(--status-success) 12%, transparent)`) |

### 2.3 Radius Scale

Replace arbitrary pixel radii (`3px`–`14px`) with six semantic steps:

| Token              | Value    | Usage                                                            |
| ------------------ | -------- | ---------------------------------------------------------------- |
| `--ui-radius-xs`   | `4px`    | Checkboxes, small tags, menu items, segmented inner buttons      |
| `--ui-radius-sm`   | `6px`    | Buttons, inputs, selects, sidebar items, small cards             |
| `--ui-radius-md`   | `8px`    | Section cards, disclosures, grouped setting rows, dropdown menus |
| `--ui-radius-lg`   | `10px`   | Dialogs, modal surfaces, popovers                                |
| `--ui-radius-xl`   | `14px`   | Command palette, composer shell                                  |
| `--ui-radius-pill` | `9999px` | Switches, status dots, pill tags                                 |

### 2.4 Spacing & Control Heights

| Token                 | Value  | Usage                                              |
| --------------------- | ------ | -------------------------------------------------- |
| `--ui-space-1`        | `4px`  | Tight icon/label gap                               |
| `--ui-space-2`        | `8px`  | Default inline gap, compact padding                |
| `--ui-space-3`        | `12px` | Card internal padding, grid gap                    |
| `--ui-space-4`        | `16px` | Detail stack section gap, panel horizontal padding |
| `--ui-space-5`        | `20px` | Detail pane padding                                |
| `--ui-space-6`        | `24px` | Wide section separation                            |
| `--control-height-sm` | `28px` | Compact buttons, inline selects, toolbar actions   |
| `--control-height-md` | `32px` | Default buttons, text inputs, footer actions       |
| `--control-height-lg` | `36px` | Header bars, tab bars, prominent option cards      |

### 2.5 Typography Scale

| Token            | Value  | Usage                                                               |
| ---------------- | ------ | ------------------------------------------------------------------- |
| `--ui-text-2xs`  | `10px` | Uppercase sidebar group labels, micro badges, keyboard hints        |
| `--ui-text-xs`   | `11px` | Field labels, helper text, metadata, small buttons, monospace paths |
| `--ui-text-sm`   | `12px` | Standard UI body, inputs, sidebar items, default buttons            |
| `--ui-text-base` | `14px` | Chat reading body, dialog/section headings                          |
| `--ui-text-lg`   | `16px` | Detail view titles (`config-detail-title`)                          |
| `--ui-text-xl`   | `18px` | Top-level page titles (`settings-general-title`)                    |

### 2.6 Elevation, Backdrops, Focus & Motion

| Token               | Value                                                          | Usage                                        |
| ------------------- | -------------------------------------------------------------- | -------------------------------------------- |
| `--ui-shadow-sm`    | `0 1px 2px rgba(15, 23, 42, 0.06)`                             | Subtle cards, buttons                        |
| `--ui-shadow-md`    | `0 8px 24px rgba(15, 23, 42, 0.14)`                            | Dropdown menus, popovers                     |
| `--ui-shadow-lg`    | `0 18px 48px rgba(15, 23, 42, 0.2)`                            | Modal dialogs, command palette               |
| `--backdrop`        | `rgba(0, 0, 0, 0.42)`                                          | Modal & dialog backdrops                     |
| `--focus-ring`      | `0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent)` | Input & control focus halo                   |
| `--transition-fast` | `140ms ease`                                                   | Hover, border, color, background transitions |
| `--transition-base` | `200ms ease`                                                   | Panel slide/resize, tab indicator            |

---

## 3. Settings UI Architecture & Grammar

All Settings surfaces live inside `SettingsPanel` (`components/SettingsPanel.tsx`) and share primitives from `components/SettingsUi.tsx` styled in `app/settings.css`.

### 3.1 Shell & Navigation

- **Dialog surface**: Centered modal (`1080px` max width, `84vh` height, `--radius-lg`, `--shadow-lg`, `--backdrop`).
- **Header (`52px` min-height)**: Left title + horizontal top navigation tabs (`settings-section-tabs`) on desktop; compact `ConfigSelect` section picker on mobile (`<= 640px`); right-aligned icon close button.
- **Active tab indicator**: Accent bottom underline (`24px` wide, `2px` tall) + elevated text weight + subtle hover background pill.

### 3.2 Two Content Layouts

1. **Band Layout (General Settings)**:
   - Centered flow (`max-width: 960px`) of horizontal two-column band cards (`minmax(160px, 1fr) minmax(0, 2.4fr)`), collapsing to single column at `<= 760px`.
   - Each card uses `--bg-panel`, `1px solid var(--border)`, `--ui-radius-lg`, consistent padding (`18px 20px`).
   - Option cards inside bands (Theme visual palette swatches, Language radio cards) share consistent surface, border, selected accent ring, and keyboard focus styling.
2. **Master-Detail Split Layout (Connections, Models, Scheduled, Skills, Sub-agents, Plugins)**:
   - `ConfigSplitView`: Left `ConfigSidebar` (`248px` on `--bg-panel`) + Right `ConfigDetail` (on `--bg`).
   - **Master Header (`ConfigSidebarHeader`)**: Left section title / filter + right-aligned `ConfigSidebarIconButton` actions (the single unified `+` add action plus optional `Refresh` / `Check updates` icon buttons). No bottom-pinned `+ Add xxx` bar.
   - **Sidebar Rows (`ConfigSidebarItem`)**: Single-line (`min-height: 34px`) for compact items (`Models`, `Skills`, `Sub-agents`) or `multiline` (`min-height: 50px`) for title + subtitle items (`Connections`, `Plugins`, `Scheduled`). Active item displays `--accent-subtle` fill + left accent indicator bar.
   - **Detail Pane (`ConfigDetail`)**: `20px` padding (`14px` on mobile), `ConfigDetailStack` capped at `max-width: 760px` with `16px` vertical rhythm.
   - **Detail Header (`ConfigDetailHeader`)**: Left identity (`ConfigDetailTitle` + `ConfigBadge` / status) + right-aligned `ConfigDetailActions`. Separated by `1px solid var(--border)`.
   - **On-Demand Save Bar (`ConfigSaveBar`)**: Never renders an empty footer bar. Appears only when there are unsaved changes (`dirty`), active creation, or an inline error. Reload notices use `ConfigBanner` with an inline action button.
   - **Destructive Confirmation (`ConfigConfirmDialog`)**: Every delete/remove action across all sections uses `ConfigConfirmDialog` (never `window.confirm()`).

### 3.3 Shared Primitives (`components/SettingsUi.tsx`)

| Primitive                                                                                                                                                                                                       | Purpose                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `ConfigPanelShell`, `ConfigSplitView`, `ConfigSidebar`, `ConfigSidebarHeader`, `ConfigSidebarIconButton`, `ConfigSidebarList`, `ConfigSidebarGroupLabel`, `ConfigSidebarItem`, `ConfigSidebarText`              | Master-detail container, unified top-right `+` header & 34px/50px list rows             |
| `ConfigDetail`, `ConfigDetailStack`, `ConfigDetailHeader`, `ConfigDetailHeaderInfo`, `ConfigDetailActions`, `ConfigDetailTitle`, `ConfigSectionTitle`, `ConfigSectionCard`, `ConfigEmptyState`, `ConfigSaveBar` | Detail pane structure & on-demand dirty save bar                                        |
| `ConfigField`, `ConfigInput`, `ConfigTextarea`, `ConfigSelect`, `ConfigCheckbox`, `ConfigSwitch`, `ConfigSegmented`                                                                                             | Standardized form controls with unified height, border, hover, disabled, and focus ring |
| `ConfigButton`                                                                                                                                                                                                  | `primary` / `secondary` / `danger` / `ghost` × `default` (`32px`) / `small` (`28px`)    |
| `ConfigBadge`, `ConfigStatusDot`, `ConfigBanner`, `ConfigCollapsible`, `ConfigDisclosure`, `ConfigConfirmDialog`                                                                                                | Status indicators, actionable banners, collapsible cards, and destructive confirmations |

---

## 4. Verification Requirements

Every design-system or Settings UI change must be verified by:

1. `node_modules/.bin/tsc --noEmit`
2. `npm run lint`
3. Unit tests (`app/design-system.test.mjs`, `components/SettingsUi.test.mjs`, `components/SettingsPanel.test.mjs`, `components/ModelsConfig.test.mjs`, `components/AgentsConfig.test.mjs`, `components/ScheduledPanel.test.mjs`)
4. Playwright E2E checks (`node e2e/themes.mjs` and `node e2e/settings-ui.mjs`) covering desktop & mobile viewports and WCAG AA contrast across all five themes.
