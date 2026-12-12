---
name: frontend-design-system
description: >-
  Use this skill when building or styling Web Admin pages, POS views, Flutter
  Seller/Merchant screens, or print/PDF UI templates. Enforces the 60-30-10
  Color Formula, tabular-nums currency formatting, and modern responsive CSS.
---

# Frontend Design System & Color Formula Skill

Follow [COLOR_FORMULA.md](../../../design-system/COLOR_FORMULA.md), [tokens.css](../../../design-system/tokens.css), and [flutter_theme.dart](../../../design-system/flutter_theme.dart).

## Steps

1. **Apply the 60-30-10 Color Formula**:
   - 60% Neutral low-chroma canvas (`--bg-canvas`), 30% elevated structural cards/sidebars (`--bg-surface`, `--bg-subtle`), 10% Abyssinian Emerald (`--accent-primary`) & Sovereign Amber (`--status-flagged`).
   - Support both Light Mode and Dark Mode cleanly (`<meta name="color-scheme" content="light dark">`, `light-dark()` + `prefers-color-scheme` fallback on Web; `EimpsTheme.light()` / `EimpsTheme.dark()` in Flutter).
   - Never use `color-mix(in oklch, ...)` with neutrals; use `color-mix(in oklab, ...)`.
2. **Accessible Status & Financial Precision**:
   - Pair every status color with an icon and text label (`QR Locked`, `QR/OCR Mismatch`, `Outage Queued`).
   - Apply `tabular-nums` (`EimpsTheme.moneyStyle` / `.tabular-money`) to all ETB values, VAT figures, shelf codes, and transaction references.
   - Mask customer phone numbers and bank/Telebirr account numbers in list views.
3. **Modern Responsive Web & POS Ergonomics**:
   - Build Web data tables with semantic `<table>` markup, sticky headers, `container-type: inline-size`, and `@container (width < 600px)` card stacking.
   - Use native `<dialog>` for receipt inspection modals and `>= 48x48` tap targets in Flutter POS screens.
   - Visually lock QR-verified fields on the Receipt Review screen so cashiers only edit OCR-derived fields.
4. **Component Fault Isolation (Mandatory ErrorBoundary)**:
   - Every new or used Web UI component (root app, sidebar/topbar layout, section views, `DataTable`, modals) **MUST** be wrapped with `ComponentErrorBoundary` or `withErrorBoundary(...)` (`code/web-admin/src/components/ui/ErrorBoundary.tsx`).
   - Fallback UI must offer `Retry Render` using design-system classes (`.card-warm`, `.badge-coral`, `.btn-sky`) without exposing stack traces, credentials, or PII.
5. **Verify**:
   - Inspect rendered views in both Light and Dark themes, desktop and `< 600px` mobile container widths, confirm ErrorBoundary wrapping on all newly added/used components, and verify zero horizontal overflow.
