# EIMPS Visual Design System & Color Formula

## 1. The Mathematical 60–30–10 Color Formula

To achieve clinical clarity for high-speed retail checkouts, receipt photo inspection, and financial auditing across bright Ethiopian daylight storefronts (Light Mode) and dim stockrooms/OLED phones (Dark Mode), all colors derive from a calibrated **OKLCH Anchor System** (`H_brand = 160°` Abyssinian Emerald, `H_neutral = 220°` Cool Slate, `H_warn = 72°` Sovereign Amber):

| Ratio | Tier | OKLCH Derivation Formula | Light Mode Hex | Dark Mode Hex | Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **60%** | **Dominant Canvas** | `L: 0.985 / 0.14`, `C: 0.006`, `H: 220°` | `#F8FAFC` | `#0B111A` | Page canvas, camera surround, table backdrop |
| **30%** | **Elevated Structure** | `L: 1.00 / 0.19`, `C: 0.008`, `H: 220°` | `#FFFFFF` / `#F1F5F9` | `#111927` / `#182234` | Bento cards, sidebars, table headers, input wells |
| **10%** | **High-Signal Accents** | `L: 0.56 / 0.72`, `C: 0.16`, `H: 160°` | `#059669` | `#10B981` | Primary CTAs, QR-verified locks, active tabs |

### Semantic Verification & Compliance Tokens (Always Paired With Icons)
Every state MUST combine **Color + Icon + Text Label** (WCAG 1.4.1):
- **Verified / Cleared (Emerald)**: `#059669` (light) / `#34D399` (dark) — Shield Check icon (`QR-Locked`, `MoR IRN Cleared`)
- **Flagged / Pending Approval (Sovereign Amber)**: `#B45309` (light) / `#FBBF24` (dark) — Alert Triangle icon (`OCR Review`, `Manual Approval`)
- **Rejected / Tamper Mismatch (Crimson)**: `#DC2626` (light) / `#F87171` (dark) — Octagon X icon (`ReceiptQrMismatch`, `Duplicate pHash`)
- **Outage / Offline Queue (Indigo)**: `#4F46E5` (light) / `#818CF8` (dark) — Cloud-Off / Sync icon (`MoR Outage Mode`, `Drift Queued`)

### Tint Mixing Rule
Dynamic surface tints use `color-mix(in oklab, var(--accent) 12%, transparent)` (never `in oklch` with low-chroma neutrals) to guarantee clean, hue-accurate subtle badges without magenta drift.

---

## 2. Typography & Financial Alignment

- **UI Sans**: `'Plus Jakarta Sans', 'Inter', system-ui, -apple-system, sans-serif` (supports crisp Latin + fallback Ethiopic Noto Sans Ethiopic).
- **Ethiopic Support**: `'Noto Sans Ethiopic', 'Abyssinica SIL', sans-serif` for Amharic item names and payer names.
- **Financial & ID Mono**: `'JetBrains Mono', ui-monospace, monospace` with `font-variant-numeric: tabular-nums;` on all **ETB amounts**, **VAT totals**, **transaction refs (`FT...`)**, and **shelf codes (`A-03-2`)**.
