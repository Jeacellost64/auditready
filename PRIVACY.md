# Privacy Policy — AuditReady

**Last updated:** December 11, 2026

AuditReady is a serverless **Atlassian Forge** application (*Runs on Atlassian* eligible). It does **not** transmit, store, or process any data on external servers outside Atlassian Cloud.

## Data Processed & Stored
- **Jira & Confluence Context (Read-only, ephemeral):** Issue metadata (key, summary, status, priority, assignee display name, subtasks, links), matching Confluence policy titles/timestamps, and related JSM incidents are queried in real time using the authenticated user's permissions to calculate the Compliance Confidence Score.
- **Audit Trail (Stored in Atlassian Forge KVS):** When a user selects a regulatory framework or records a compliance sign-off, AuditReady stores the project framework ID, issue key, decision (`APPROVED`, `APPROVED_EXCEPTION`, or `HOLD`), written rationale, score snapshot, timestamp, and the reviewer's display name (`actorName`) inside Atlassian-hosted Forge Key-Value Storage (`storage:app`).

## Data Sharing & Third Parties
AuditReady has **zero external egress** and does **not** sell or share data with any third party.

## Contact
For questions or data requests, please open an issue in the public GitHub repository: **https://github.com/Jeacellost64/auditready/issues**
