import {
  evaluateIssueCompliance,
  recordComplianceSignoff,
  createComplianceSubtask,
  postAuditComment,
  evaluatePreReleaseGate
} from '../services/contextEngine';

/**
 * Rovo & MCP Action: Evaluates cross-product compliance & confidence for a Jira issue.
 */
export async function evaluateComplianceHandler(payload) {
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey;
  if (!issueKey) {
    return {
      error: 'Missing required parameter: issueKey (e.g. "FIN-12").'
    };
  }

  try {
    const result = await evaluateIssueCompliance(issueKey.trim().toUpperCase());
    return {
      issueKey: result.issueKey,
      summary: result.summary,
      confidenceScore: result.score,
      verdict: result.verdict,
      verdictLabel: result.verdictLabel,
      framework: result.framework.standard,
      shipThreshold: result.shipThreshold,
      pathToShip: result.pathToShip,
      risks: result.risks,
      blockingIssues: result.jira.blockers,
      openSubtasks: result.jira.openSubtasks,
      matchingPolicies: result.confluence.policies.map((p) => ({
        title: p.title,
        space: p.space,
        stale: p.stale,
        lastUpdated: p.lastUpdated
      })),
      relatedOpenIncidents: result.incidents.incidents,
      recordedSignoff: result.signoff,
      evaluatedAt: result.evaluatedAt
    };
  } catch (err) {
    return { error: err.message || `Failed to evaluate ${issueKey}` };
  }
}

/**
 * Rovo & MCP Action: Generates a structured, audit-ready evidence report for an issue.
 */
export async function generateAuditEvidenceHandler(payload) {
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey;
  if (!issueKey) {
    return {
      error: 'Missing required parameter: issueKey (e.g. "FIN-12").'
    };
  }

  try {
    const ev = await evaluateIssueCompliance(issueKey.trim().toUpperCase());

    const lines = [
      `# AuditReady Compliance Evidence Package — ${ev.issueKey}`,
      `- **Summary:** ${ev.summary}`,
      `- **Project:** ${ev.projectName} (${ev.projectKey})`,
      `- **Status / Priority:** ${ev.status} / ${ev.priority}`,
      `- **Accountable Owner:** ${ev.assignee}`,
      `- **Regulatory Framework:** ${ev.framework.label} — ${ev.framework.standard} (SHIP threshold ${ev.shipThreshold}+)`,
      `- **Confidence Score:** ${ev.score}/100 (**${ev.verdict}** — ${ev.verdictLabel})`,
      `- **Evaluated At (UTC):** ${ev.evaluatedAt}`,
      '',
      '## 1. Cross-Product Context Findings',
      `- **Jira Blockers:** ${ev.jira.blockers.length === 0 ? 'None' : ev.jira.blockers.map((b) => `${b.key} (${b.status})`).join(', ')}`,
      `- **Open Subtasks:** ${ev.jira.openSubtasks.length}/${ev.jira.totalSubtasks}`,
      `- **Confluence Policies Matched:** ${ev.confluence.policies.length === 0 ? 'None found' : ev.confluence.policies.map((p) => `${p.title} [${p.space}]${p.stale ? ' (STALE >180d)' : ''}`).join('; ')}`,
      `- **Open Related JSM/Jira Incidents:** ${ev.incidents.incidents.length === 0 ? 'None' : ev.incidents.incidents.map((i) => `${i.key} (${i.priority})`).join(', ')}`,
      '',
      '## 2. Identified Compliance Risks',
      ...(ev.risks.length === 0
        ? ['- No compliance gaps detected across Jira, Confluence, or JSM.']
        : ev.risks.map((r) => `- **[${r.severity}] (${r.source}, -${r.points} pts):** ${r.message}`)),
      '',
      `## 3. Path to SHIP (${ev.shipThreshold}+)`,
      ...(ev.pathToShip.length === 0
        ? ['- Already meets the framework threshold.']
        : ev.pathToShip.map((p, i) => `${i + 1}. ${p.fix} → +${p.points} pts (projected ${p.projectedScore}/100)`)),
      '',
      '## 4. Formal Sign-Off Record',
      ev.signoff
        ? `- **Decision:** ${ev.signoff.decision} by ${ev.signoff.actorName} at ${ev.signoff.recordedAt} (Score at decision: ${ev.signoff.scoreAtDecision}/100)\n- **Rationale:** ${ev.signoff.rationale}`
        : '- Pending formal compliance sign-off.'
    ];

    return {
      issueKey: ev.issueKey,
      confidenceScore: ev.score,
      verdict: ev.verdict,
      evidenceMarkdown: lines.join('\n')
    };
  } catch (err) {
    return { error: err.message || `Failed to generate audit evidence for ${issueKey}` };
  }
}

/**
 * Rovo & MCP Action: Persists a formal compliance sign-off, exception, or hold decision.
 */
export async function recordSignoffHandler(payload) {
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey;
  const rawDecision = String(payload?.decision || '').trim().toUpperCase();
  const decision = rawDecision === 'APPROVED' || rawDecision === 'HOLD' ? rawDecision : null;

  if (!issueKey || !decision) {
    return {
      saved: false,
      error: 'Required parameters: issueKey and decision ("APPROVED" or "HOLD").'
    };
  }

  try {
    const record = await recordComplianceSignoff({
      issueKey: issueKey.trim().toUpperCase(),
      decision,
      rationale: payload?.rationale || '',
      actorName: payload?.actorName
    });

    return {
      saved: true,
      record
    };
  } catch (err) {
    return {
      saved: false,
      error: err.message || 'Failed to record compliance sign-off.'
    };
  }
}

/**
 * Rovo & MCP Action: Evaluates a pre-release gate across a project or comma-separated list of issues.
 */
export async function preReleaseGateHandler(payload) {
  const projectKey = payload?.projectKey || payload?.context?.jira?.projectKey || '';
  const issueKeys = payload?.issueKeys || '';

  if (!projectKey && !issueKeys) {
    return {
      gateDecision: 'BLOCK',
      error: 'Missing required parameter: provide projectKey (e.g. "FIN") or issueKeys (e.g. "FIN-1, FIN-3").'
    };
  }

  try {
    return await evaluatePreReleaseGate({ projectKey, issueKeys });
  } catch (err) {
    return {
      gateDecision: 'BLOCK',
      error: err.message || 'Failed to evaluate pre-release compliance gate.'
    };
  }
}

/**
 * Rovo & MCP Action: Creates a compliance verification subtask under a Jira issue.
 */
export async function createSubtaskActionHandler(payload) {
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey;
  if (!issueKey) {
    return {
      created: false,
      error: 'Missing required parameter: issueKey (e.g. "FIN-1").'
    };
  }

  const normalizedKey = issueKey.trim().toUpperCase();
  try {
    const created = await createComplianceSubtask(normalizedKey, payload?.summary);
    return {
      created: true,
      parentIssueKey: normalizedKey,
      subtaskKey: created.key,
      subtaskId: created.id
    };
  } catch (err) {
    return {
      created: false,
      error: err.message || `Failed to create compliance subtask under ${normalizedKey}.`
    };
  }
}

/**
 * Rovo & MCP Action: Stamps an official ADF compliance evidence comment onto a Jira issue.
 */
export async function postAuditCommentActionHandler(payload) {
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey;
  if (!issueKey) {
    return {
      posted: false,
      error: 'Missing required parameter: issueKey (e.g. "FIN-1").'
    };
  }

  const normalizedKey = issueKey.trim().toUpperCase();
  try {
    const res = await postAuditComment(normalizedKey);
    return {
      posted: true,
      issueKey: normalizedKey,
      commentId: res.commentId,
      confidenceScore: res.score,
      verdict: res.verdict
    };
  } catch (err) {
    return {
      posted: false,
      error: err.message || `Failed to post audit comment on ${normalizedKey}.`
    };
  }
}
