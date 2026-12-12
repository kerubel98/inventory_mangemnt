---
description: Enforces the 60-30-10 color formula, semantic tokens, typography, and high-speed POS/Web Admin UI standards.
---

# Frontend Design System & Color Formula Rules

1. **Strict 60-30-10 Color Formula**:
   - **60% Dominant Surface**: Neutral background & structural canvas (`--bg-canvas`, `--bg-surface`) derived from low-chroma slate/alabaster (`H: 215–220`, `C <= 0.015` in OKLCH) so receipt photos, QR codes, and KPI figures have zero visual noise.
   - **30% Secondary Structure**: Elevated cards, sidebars, table headers, borders (`--bg-elevated`, `--border-subtle`) maintaining crisp `>= 1.15:1` surface separation and `>= 4.5:1` WCAG AA text contrast.
   - **10% High-Signal Accents**: Reserved strictly for primary CTAs and verified financial states:
     - Primary Brand / Action: **Abyssinian Emerald** (`#059669` light / `#10B981` dark)
     - Secondary Fintech Highlight: **Sovereign Gold / Amber** (`#D97706` light / `#F59E0B` dark) for warnings, flagged reviews, and Ethiopia-inspired warm clarity
     - Semantic Statuses: Verified (`Emerald`), Flagged/Pending (`Amber`), Rejected/Tampered (`Crimson #DC2626`), Outage/Offline (`Indigo-Violet #6366F1`).
2. **Financial & Tabular Precision**:
   - All ETB prices, ledger totals, VAT figures, timestamps, and transaction references MUST use `font-variant-numeric: tabular-nums` and monospace/grotesque alignment so columns scan vertically without jitter.
   - Format currency consistently as `ETB 1,250.00` (or `1,250.00 Br`).
3. **Zero-Friction Embedded Camera POS UX**:
   - Never show a mode selector ("Item QR vs Payment QR vs Voucher QR") to the cashier. Use the unified `QrRouter` with live visual bounding box and auto-classification badge.
   - On the Receipt Review screen, visually **lock** fields verified by QR/Provider with a green shield badge while highlighting OCR-only fields as editable.
   - Support both Dark Mode (for dim retail shops / battery-saving OLED phones) and High-Contrast Light Mode (for bright daylight storefronts) via CSS `color-scheme` and Flutter `ColorScheme`.
4. **Accessibility & Touch Targets**:
   - POS tap targets must be `>= 48x48 dp/px`. Respect `prefers-reduced-motion` and OS font scaling.
