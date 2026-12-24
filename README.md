# AuditReady — Cross-Product Regulatory Compliance & Confidence Engine

> Built for **Atlassian Codegeist 2026: Build with context. Ship with confidence.**  
> **Track:** Apps for Specialized Industries · **Bonus:** Best App with Atlassian MCP Server (`rovo:mcp`) & Best Rovo Agents (`rovo:agent`)  
> **Platform:** 100% Serverless Atlassian Forge (*Runs on Atlassian* eligible)

## Overview
**AuditReady** eliminates blind approvals in regulated industries (FinTech, Healthcare, ISO/SOC 2) by connecting live organizational context across **Jira**, **Confluence**, and **Jira Service Management (JSM)** directly inside every issue and project—and exposing the same compliance engine to **Atlassian Rovo** and external AI tools via **Atlassian MCP (`rovo:mcp`)**.

## Key Features
- **Live Confidence Score (0–100) & Verdict (`SHIP` / `CAUTION` / `HOLD`):** Deterministic, explainable risk scoring across Jira blockers/subtasks/ownership, Confluence policy coverage & freshness (>180d staleness), and open related JSM/Jira incidents.
- **Industry Regulatory Frameworks:** Per-project framework selector (*General Governance*, *FinTech PCI DSS / KYC / AML*, *Healthcare HIPAA*, *ISO 27001 / SOC 2*) persisted in `@forge/kvs`, dynamically tuning Confluence policy matching, `SHIP` thresholds (80 / 85 / 90+), and audit evidence headers.
- **Path to SHIP & One-Click Remediation:** Shows the exact minimal set of fixes required to cross the regulatory threshold, plus 1-click **Assign to Me** and **Create Compliance Verification Subtask** actions.
- **Exception Governance & Auditable Sign-Offs:** Approving below the regulatory threshold requires a written justification (min. 10 chars) and is recorded as `APPROVED_EXCEPTION` in Forge KVS.
- **One-Click Audit Evidence Package & Jira Comment:** Generates a structured Markdown compliance evidence report and stamps a rich ADF compliance panel directly into the Jira issue's comment history.
- **Project Compliance Radar (`jira:projectPage`):** Portfolio-level readiness table + live audit trail log.
- **Rovo Agent (`rovo:agent`) & Atlassian MCP Server (`rovo:mcp`):** Exposes **6 full-lifecycle compliance tools** (`evaluate-compliance`, `pre-release-gate`, `generate-audit-evidence`, `create-compliance-subtask`, `post-audit-comment`, and `record-compliance-signoff`) to Rovo Chat/Studio and external MCP clients (`https://mcp.atlassian.com/forge/08084b89-73d2-46f6-bcf0-635f59db369d`).

## Architecture
- `manifest.yml` — Declares `jira:issuePanel`, `jira:projectPage`, `rovo:agent`, `rovo:mcp`, `action`, `function`, and granular Jira/Confluence/Storage scopes.
- `src/services/contextEngine.js` — Cross-product Jira/Confluence/JSM aggregation, regulatory framework engine, deterministic scoring, ADF comment publishing, and `@forge/kvs` audit trail.
- `src/actions/complianceActions.js` — Shared Forge Actions powering both `rovo:agent` and `rovo:mcp`.
- `src/resolvers/index.js` — UI Kit 2 backend resolvers.
- `src/frontend/index.jsx` — Native UI Kit 2 Issue Panel (`AuditReady Confidence`).
- `src/frontend/projectPage.jsx` — Native UI Kit 2 Project Dashboard (`AuditReady Radar`).

## Local Development & Deployment
```bash
npm install
forge lint
forge deploy -e production
forge install -e production -p jira
forge install -e production -p confluence
```
