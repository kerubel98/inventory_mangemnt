# EIMPS — Ethiopian Inventory, Mobile-Money Payment & MoR E-Invoice System

This project space contains the complete architecture, vertical item-sliced implementation plan, class-aligned Acceptance Criteria & test matrix, embedded camera OCR/QR pipeline specification, slick frontend design template with color formula, AI agent governance rules, and workspace skills derived from [OOD Template Inventory & Mobile-Money Payment System.docx](file:///c:/Users/hp/Desktop/inventory_mangemnt/OOD%20Template%20Inventory%20%26%20Mobile-Money%20Payment%20System.docx).

---

## Project Space Directory Map

| Path | Purpose |
| :--- | :--- |
| [AGENTS.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/AGENTS.md) | Master AI Agent Governance, 7 EIMPS invariants, RBAC & DoD |
| [agent-handoffs/INDEX.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/agent-handoffs/INDEX.md) | Closed-loop hub (`/summarize`, `/audit`, `/sign-off`, `/resume`, `plan/`, `audit/`) |
| [.agents/rules/](file:///c:/Users/hp/Desktop/inventory_mangemnt/.agents/rules/architecture-and-ha.md) | Always-on Antigravity rules (`architecture-and-ha`, `testing-and-ac`, `security-and-compliance`, `ui-color-formula`) |
| [.agents/skills/](file:///c:/Users/hp/Desktop/inventory_mangemnt/.agents/skills/domain-invariants-and-tdd/SKILL.md) | 11 workspace skills (5 domain/ops + `development-workflow`, `audit`, `code-audit`, `sign-off`, `summarize`, `resume`) |
| [docs/PROJECT_SPEC.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/PROJECT_SPEC.md) | Full domain model, database schema, RBAC, and REST API specification |
| [docs/ARCHITECTURE_AND_HA.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/ARCHITECTURE_AND_HA.md) | System topology, sequence flows, state machines, and Localhost HA blueprint |
| [docs/ITEM_SLICED_PLAN.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/ITEM_SLICED_PLAN.md) | Vertical Slice 0 -> Slice 8 (incl. Slice 4B) delivery roadmap with strict AC gates |
| [docs/CLASS_ACCEPTANCE_TESTS.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/CLASS_ACCEPTANCE_TESTS.md) | Class-by-class Acceptance Criteria (`AC-*`) aligned 1:1 with test cases |
| [docs/OCR_QR_CAMERA_SPEC.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/OCR_QR_CAMERA_SPEC.md) | High-accuracy ML Kit + Server OCR, QR Router, glare handling & pHash pipeline |
| [docs/PAYMENT_VERIFICATION_INTEGRATION_PLAN.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/docs/PAYMENT_VERIFICATION_INTEGRATION_PLAN.md) | Merchant Web Payment Verification Integration System (API, Lookup, SMS Relay, SSRF, Health) |
| [design-system/COLOR_FORMULA.md](file:///c:/Users/hp/Desktop/inventory_mangemnt/design-system/COLOR_FORMULA.md) | Mathematical 60–30–10 OKLCH Color Formula & typography tokens |
| [design-system/index.html](file:///c:/Users/hp/Desktop/inventory_mangemnt/design-system/index.html) | Interactive Web Admin + Flutter Camera-POS Frontend Design Template |
| [design-system/tokens.css](file:///c:/Users/hp/Desktop/inventory_mangemnt/design-system/tokens.css) | Production CSS custom properties (`light-dark()`, Forced Colors, tabular-nums) |
| [design-system/flutter_theme.dart](file:///c:/Users/hp/Desktop/inventory_mangemnt/design-system/flutter_theme.dart) | Matching Flutter Material 3 `ThemeData` & `EimpsStatusColors` extension |
| [code/](file:///c:/Users/hp/Desktop/inventory_mangemnt/code/docker-compose.yml) | Full implementation workspace (`code/backend/`, `code/web-admin/`, `code/mobile/eimps_mobile/`, `code/infra/`) |
