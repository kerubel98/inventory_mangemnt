# Development Plan: Python OCR/pHash Worker, PostgreSQL Repository Wiring & React/Vite Web Admin

**Plan ID:** `PLAN-OCR-WORKER-PG-REACT-2026-12-10`  
**Date:** 2026-12-10  
**Status:** `COMPLETED`  
**Target Modules:** `code/ocr-worker/`, `code/backend/src/infra/`, `code/backend/src/payment/`, `code/docker-compose.yml`, `code/web-admin/`  
**Governing EIMPS Invariants:** `INV-1` (Zero-Trust Server Re-OCR & pHash), `INV-3` (Authority of Price), `INV-5` (RBAC & Audit), `INV-6` (ACID Postgres Transaction & FEFO Locks), `INV-7` (Localhost HA)

## 1. Objective
1. Add a dedicated Python OCR/QR/pHash microservice (`code/ocr-worker/`) with OpenCV/PaddleOCR/Tesseract/pyzbar pipeline, `/health/live`, `/health/ready`, and `POST /process-receipt`, wired into `code/docker-compose.yml`.
2. Add PostgreSQL ACID repository & `OcrWorkerClient` wiring (`code/backend/src/infra/postgres_repo.ts`, `code/backend/src/payment/ocr_worker_client.ts`) aligned with `code/infra/postgres/schema.sql`.
3. Upgrade `code/web-admin/` to **React + TypeScript + Vite** preserving the approved 6-color palette (`#99CDD8`, `#DAEBE3`, `#FDE8D3`, `#F3C3B2`, `#CFD6C4`, `#657166`).

## 2. Verification Commands
- Python Worker Tests: `cd code/ocr-worker && python -m unittest discover -s tests`
- Backend AC Tests: `cd code/backend && npm test`
- Flutter Tests: `cd code/mobile/eimps_mobile && flutter analyze && flutter test`
- Docker Compose Check: `cd code && docker compose config -q`
