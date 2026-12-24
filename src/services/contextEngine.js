import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'are',
  'para', 'con', 'los', 'las', 'una', 'uno', 'del', 'por', 'que', 'como',
  'update', 'create', 'add', 'fix', 'new', 'test', 'issue', 'task', 'change',
  'actualizar', 'crear', 'agregar', 'revisar', 'cambiar', 'mejorar', 'flujo',
  'nuevo', 'nueva', 'sobre', 'entre', 'hacia', 'desde', 'todo', 'toda'
]);

/**
 * Extracts up to 3 meaningful keywords from issue summary, labels, and components
 * to query related Confluence policies and JSM incidents.
 */
function extractKeywords(issue) {
  const fields = issue.fields || {};
  const summaryWords = (fields.summary || '').split(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ]+/);
  // Prioritize acronyms/uppercase domain terms (e.g. KYC, PCI, HIPAA) and labels/components
  const prioritized = [
    ...(fields.labels || []),
    ...((fields.components || []).map((c) => c.name)),
    ...summaryWords.filter((w) => w.length >= 2 && w === w.toUpperCase() && /[A-Z]/.test(w)),
    ...summaryWords
  ];

  const unique = [];
  const seen = new Set();
  for (const raw of prioritized) {
    const clean = String(raw || '').trim().toLowerCase();
    if (clean.length < 3 || STOP_WORDS.has(clean) || seen.has(clean)) continue;
    seen.add(clean);
    unique.push(clean);
    if (unique.length >= 3) break;
  }
  return unique;
}

/**
 * Calls Jira REST API preferring user context, falling back to app context
 * when invoked from background or headless triggers.
 */
async function callJira(pathRoute, options = {}) {
  try {
    return await api.asUser().requestJira(pathRoute, options);
  } catch (err) {
    return await api.asApp().requestJira(pathRoute, options);
  }
}

/**
 * Calls Confluence REST API preferring user context with graceful fallback.
 */
async function callConfluence(pathRoute, options = {}) {
  try {
    return await api.asUser().requestConfluence(pathRoute, options);
  } catch (err) {
    return await api.asApp().requestConfluence(pathRoute, options);
  }
}

/**
 * Evaluates Jira issue governance: blockers, incomplete subtasks, owner, description.
 */
function analyzeJiraGovernance(issue) {
  const fields = issue.fields || {};
  const blockers = [];
  const links = fields.issuelinks || [];

  for (const link of links) {
    const typeName = (link.type?.name || '').toLowerCase();
    const inwardDesc = (link.type?.inward || '').toLowerCase();
    if (link.inwardIssue && (inwardDesc.includes('blocked') || typeName.includes('block'))) {
      const statusCat = link.inwardIssue.fields?.status?.statusCategory?.key;
      if (statusCat !== 'done') {
        blockers.push({
          key: link.inwardIssue.key,
          summary: link.inwardIssue.fields?.summary || 'Blocking issue',
          status: link.inwardIssue.fields?.status?.name || 'Open'
        });
      }
    }
  }

  const subtasks = fields.subtasks || [];
  const openSubtasks = subtasks
    .filter((st) => st.fields?.status?.statusCategory?.key !== 'done')
    .map((st) => ({
      key: st.key,
      summary: st.fields?.summary || 'Subtask',
      status: st.fields?.status?.name || 'Open'
    }));

  const hasAssignee = Boolean(fields.assignee);
  const hasDescription = Boolean(fields.description);

  return {
    blockers,
    openSubtasks,
    totalSubtasks: subtasks.length,
    hasAssignee,
    hasDescription
  };
}

/**
 * Regulatory frameworks supported by AuditReady. Each framework tunes the
 * Confluence policy search, the SHIP threshold, and the audit report header.
 */
export const FRAMEWORKS = {
  GENERAL: {
    id: 'GENERAL',
    label: 'General Governance',
    standard: 'Internal Change Governance',
    policyTerms: ['compliance', 'policy', 'política', 'SOP', 'audit'],
    shipThreshold: 80,
    requireDescription: false
  },
  FINTECH: {
    id: 'FINTECH',
    label: 'FinTech (PCI DSS / KYC / AML)',
    standard: 'PCI DSS v4.0 · KYC / AML',
    policyTerms: ['KYC', 'AML', 'PCI', 'pagos', 'payments', 'fraud', 'política', 'policy'],
    shipThreshold: 85,
    requireDescription: true
  },
  HEALTHCARE: {
    id: 'HEALTHCARE',
    label: 'Healthcare (HIPAA)',
    standard: 'HIPAA Security & Privacy Rule',
    policyTerms: ['HIPAA', 'PHI', 'patient', 'paciente', 'privacy', 'privacidad', 'policy', 'política'],
    shipThreshold: 90,
    requireDescription: true
  },
  ISO27001: {
    id: 'ISO27001',
    label: 'ISO 27001 / SOC 2',
    standard: 'ISO/IEC 27001:2022 · SOC 2 Type II',
    policyTerms: ['ISO', 'SOC', 'security', 'seguridad', 'access', 'acceso', 'policy', 'política'],
    shipThreshold: 80,
    requireDescription: true
  }
};

export async function getProjectFramework(projectKey) {
  if (!projectKey) return FRAMEWORKS.GENERAL;
  const id = await kvs.get(`framework:${projectKey}`).catch(() => null);
  return FRAMEWORKS[id] || FRAMEWORKS.GENERAL;
}

export async function setProjectFramework(projectKey, frameworkId) {
  if (!FRAMEWORKS[frameworkId]) {
    throw new Error(`Unknown framework: ${frameworkId}`);
  }
  await kvs.set(`framework:${projectKey}`, frameworkId);
  return FRAMEWORKS[frameworkId];
}

let cachedSiteOrigin = '';

function extractSiteOrigin(selfUrl) {
  try {
    const origin = new URL(selfUrl).origin;
    return origin.includes('api.atlassian.com') ? '' : origin;
  } catch (_) {
    return '';
  }
}

async function resolveSiteOrigin(fallbackSelfUrl = '') {
  if (cachedSiteOrigin) return cachedSiteOrigin;
  try {
    const res = await callJira(route`/rest/api/3/serverInfo`);
    if (res.ok) {
      const info = await res.json();
      if (info.baseUrl) {
        cachedSiteOrigin = new URL(info.baseUrl).origin;
        return cachedSiteOrigin;
      }
    }
  } catch (_) {
    // Fallback below
  }
  return extractSiteOrigin(fallbackSelfUrl);
}

/**
 * Searches Confluence for policy, SOP, or compliance pages matching issue context.
 */
async function fetchConfluencePolicies(keywords, framework = FRAMEWORKS.GENERAL, siteOrigin = '') {
  try {
    const keywordFilters = keywords.map((k) => `text ~ "${k.replace(/"/g, '')}"`);
    const policyFilters = [
      ...keywordFilters,
      ...framework.policyTerms.map((t) => `title ~ "${t.replace(/"/g, '')}"`)
    ];
    const cql = `type = page AND (${policyFilters.join(' OR ')})`;
    const res = await callConfluence(
      route`/wiki/rest/api/search?cql=${cql}&limit=5`
    );

    if (!res.ok) {
      return { available: false, policies: [], error: `HTTP ${res.status}` };
    }

    const data = await res.json();
    const now = Date.now();
    const policies = (data.results || []).map((item) => {
      const page = item.content || item;
      const when = item.lastModified || page.version?.when || null;
      const ageDays = when ? Math.floor((now - new Date(when).getTime()) / (1000 * 60 * 60 * 24)) : null;
      const relUrl = item.url ? (item.url.startsWith('/wiki') ? item.url : `/wiki${item.url}`) : null;
      return {
        id: page.id || item.url || item.title,
        title: page.title || item.title,
        space: item.resultGlobalContainer?.title || page.space?.name || 'Confluence',
        url: relUrl ? `${siteOrigin}${relUrl}` : null,
        lastUpdated: when,
        ageDays,
        stale: ageDays !== null && ageDays > 180
      };
    });

    return { available: true, policies };
  } catch (error) {
    return { available: false, policies: [], error: error.message };
  }
}

const INCIDENT_TYPE_REGEX = /(incident|incidente|bug|error|problem|outage|defect)/i;
const HIGH_PRIORITY_REGEX = /(highest|high|critical|blocker|más alta|alta|crítica)/i;
const INCIDENT_SUMMARY_REGEX = /(fallo|error|bug|outage|incident|incidente|caída|timeout|crash|failure)/i;

function isIncidentLikeIssue(item) {
  const typeName = item.fields?.issuetype?.name || '';
  const priorityName = item.fields?.priority?.name || '';
  const summary = item.fields?.summary || '';
  return (
    INCIDENT_TYPE_REGEX.test(typeName) ||
    HIGH_PRIORITY_REGEX.test(priorityName) ||
    INCIDENT_SUMMARY_REGEX.test(summary)
  );
}

/**
 * Searches Jira / JSM for open related incidents or high-priority bugs sharing context.
 * Filters out normal improvement tasks to avoid false positives.
 */
async function fetchRelatedIncidents(issueKey, projectKey, keywords, siteOrigin = '') {
  try {
    const keywordClause = keywords.length > 0
      ? ` AND (${keywords.map((k) => `text ~ "${k.replace(/"/g, '')}"`).join(' OR ')})`
      : '';
    const jql = `key != "${issueKey}" AND (parent is EMPTY OR parent != "${issueKey}") AND statusCategory != Done${keywordClause} ORDER BY updated DESC`;

    const res = await callJira(
      route`/rest/api/3/search/jql?jql=${jql}&maxResults=10&fields=summary,status,priority,issuetype,updated`
    );

    if (!res.ok) {
      return { available: false, incidents: [], error: `HTTP ${res.status}` };
    }

    const data = await res.json();
    const incidents = (data.issues || [])
      .filter(isIncidentLikeIssue)
      .slice(0, 5)
      .map((item) => ({
        key: item.key,
        summary: item.fields?.summary || 'Related issue',
        type: item.fields?.issuetype?.name || 'Issue',
        status: item.fields?.status?.name || 'Open',
        priority: item.fields?.priority?.name || 'Medium',
        url: siteOrigin ? `${siteOrigin}/browse/${item.key}` : null
      }));

    return { available: true, incidents };
  } catch (error) {
    return { available: false, incidents: [], error: error.message };
  }
}

/**
 * Computes deterministic Confidence Score (0-100), status verdict, and actionable gaps.
 */
function computeConfidenceScore(jiraGov, confluenceCtx, incidentCtx, framework = FRAMEWORKS.GENERAL) {
  let score = 100;
  const risks = [];

  const addRisk = (severity, source, message, points, fix, fixAction = null) => {
    score -= points;
    risks.push({ severity, source, message, points, fix, fixAction });
  };

  if (jiraGov.blockers.length > 0) {
    addRisk(
      'HIGH', 'Jira',
      `${jiraGov.blockers.length} blocking issue(s) unresolved (${jiraGov.blockers.map((b) => b.key).join(', ')}).`,
      Math.min(40, jiraGov.blockers.length * 25),
      `Resolve blocking issue(s): ${jiraGov.blockers.map((b) => b.key).join(', ')}.`
    );
  }

  if (jiraGov.openSubtasks.length > 0) {
    addRisk(
      'MEDIUM', 'Jira',
      `${jiraGov.openSubtasks.length} compliance/delivery subtask(s) still open.`,
      Math.min(20, jiraGov.openSubtasks.length * 10),
      `Complete open subtask(s): ${jiraGov.openSubtasks.map((s) => s.key).join(', ')}.`
    );
  }

  if (!jiraGov.hasAssignee) {
    addRisk(
      'MEDIUM', 'Jira',
      'No accountable owner assigned to this change.',
      10,
      'Assign an accountable owner.',
      'ASSIGN_TO_ME'
    );
  }

  if (!jiraGov.hasDescription) {
    addRisk(
      framework.requireDescription ? 'MEDIUM' : 'LOW', 'Jira',
      `Issue description is empty; audit rationale is missing${framework.requireDescription ? ` (required by ${framework.standard})` : ''}.`,
      framework.requireDescription ? 10 : 5,
      'Add a description documenting the change rationale.'
    );
  }

  if (confluenceCtx.available) {
    if (confluenceCtx.policies.length === 0) {
      addRisk(
        'HIGH', 'Confluence',
        `No matching ${framework.standard} policy or SOP found in Confluence.`,
        20,
        `Publish a Confluence policy covering this change (${framework.policyTerms.slice(0, 3).join(', ')}).`
      );
    } else if (confluenceCtx.policies.every((p) => p.stale)) {
      addRisk(
        'MEDIUM', 'Confluence',
        'Matching Confluence policies have not been reviewed in over 180 days.',
        10,
        'Review and re-publish the matching Confluence policy.'
      );
    }
  }

  if (incidentCtx.available && incidentCtx.incidents.length > 0) {
    addRisk(
      'HIGH', 'JSM / Incidents',
      `${incidentCtx.incidents.length} open related incident(s) or high-priority bug(s) detected.`,
      Math.min(25, incidentCtx.incidents.length * 15),
      `Resolve related incident(s): ${incidentCtx.incidents.map((i) => i.key).join(', ')}.`
    );
  }

  score = Math.max(0, Math.min(100, score));
  const shipThreshold = framework.shipThreshold || 80;

  let verdict = 'SHIP';
  let verdictLabel = `Audit Ready — Meets ${framework.standard} threshold (${shipThreshold}+)`;
  if (score < 50) {
    verdict = 'HOLD';
    verdictLabel = 'Hold — Critical Compliance Gaps';
  } else if (score < shipThreshold) {
    verdict = 'CAUTION';
    verdictLabel = `Caution — Below ${framework.standard} threshold (${shipThreshold})`;
  }

  // Path to SHIP: the minimal set of highest-impact fixes to reach the threshold
  const pathToShip = [];
  let projected = score;
  for (const risk of [...risks].sort((a, b) => b.points - a.points)) {
    if (projected >= shipThreshold) break;
    projected = Math.min(100, projected + risk.points);
    pathToShip.push({ fix: risk.fix, points: risk.points, projectedScore: projected, fixAction: risk.fixAction });
  }

  return { score, verdict, verdictLabel, risks, shipThreshold, pathToShip };
}

function evaluateSignoffFreshness(signoff, currentScore, shipThreshold) {
  if (!signoff) return null;
  const droppedSignificantly = (signoff.scoreAtDecision - currentScore) >= 10;
  const fellBelowThreshold = signoff.decision === 'APPROVED' && currentScore < shipThreshold;
  const stale = fellBelowThreshold || (signoff.decision === 'APPROVED' && droppedSignificantly);

  return {
    ...signoff,
    stale,
    staleReason: stale
      ? `Context changed after approval (score ${signoff.scoreAtDecision} → ${currentScore}, threshold ${shipThreshold}+). Re-verification required.`
      : null
  };
}

/**
 * Full cross-product compliance & confidence evaluation for a Jira issue.
 */
export async function evaluateIssueCompliance(issueKey) {
  const issueRes = await callJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,description,status,priority,issuetype,assignee,labels,components,subtasks,issuelinks,project,updated`
  );

  if (!issueRes.ok) {
    throw new Error(`Failed to load Jira issue ${issueKey} (HTTP ${issueRes.status})`);
  }

  const issue = await issueRes.json();
  const projectKey = issue.fields?.project?.key || '';
  const keywords = extractKeywords(issue);

  const [siteOrigin, framework] = await Promise.all([
    resolveSiteOrigin(issue.self),
    getProjectFramework(projectKey)
  ]);

  const [jiraGov, confluenceCtx, incidentCtx, savedSignoff] = await Promise.all([
    Promise.resolve(analyzeJiraGovernance(issue)),
    fetchConfluencePolicies(keywords, framework, siteOrigin),
    fetchRelatedIncidents(issueKey, projectKey, keywords, siteOrigin),
    kvs.get(`signoff:${issueKey}`).catch(() => null)
  ]);

  // Attach clickable URLs to Jira blockers and subtasks
  if (siteOrigin) {
    jiraGov.blockers = jiraGov.blockers.map((b) => ({ ...b, url: `${siteOrigin}/browse/${b.key}` }));
    jiraGov.openSubtasks = jiraGov.openSubtasks.map((s) => ({ ...s, url: `${siteOrigin}/browse/${s.key}` }));
  }

  const scoring = computeConfidenceScore(jiraGov, confluenceCtx, incidentCtx, framework);
  const signoff = evaluateSignoffFreshness(savedSignoff, scoring.score, scoring.shipThreshold);

  return {
    issueKey,
    siteOrigin,
    summary: issue.fields?.summary || '',
    issueType: issue.fields?.issuetype?.name || 'Task',
    status: issue.fields?.status?.name || 'Open',
    priority: issue.fields?.priority?.name || 'Medium',
    assignee: issue.fields?.assignee?.displayName || 'Unassigned',
    projectKey,
    projectName: issue.fields?.project?.name || projectKey,
    keywords,
    framework,
    ...scoring,
    jira: jiraGov,
    confluence: confluenceCtx,
    incidents: incidentCtx,
    signoff,
    evaluatedAt: new Date().toISOString()
  };
}

async function resolveCurrentActorName(fallback = 'Compliance Reviewer') {
  try {
    const meRes = await api.asUser().requestJira(route`/rest/api/3/myself`);
    if (meRes.ok) {
      const me = await meRes.json();
      if (me.displayName) return me.displayName;
    }
  } catch (_) {
    // Use fallback
  }
  return fallback;
}

/**
 * Persists a formal compliance sign-off or hold decision in Forge KVS
 * and appends it to the project's audit trail.
 */
export async function recordComplianceSignoff({ issueKey, decision, rationale, actorName }) {
  const [evaluation, resolvedActor] = await Promise.all([
    evaluateIssueCompliance(issueKey),
    actorName ? Promise.resolve(actorName) : resolveCurrentActorName()
  ]);
  const cleanRationale = String(rationale || '').trim();
  const isException = decision === 'APPROVED' && evaluation.score < evaluation.shipThreshold;

  if (isException && cleanRationale.length < 10) {
    throw new Error(
      `Approving below the ${evaluation.framework.standard} threshold (${evaluation.score}/${evaluation.shipThreshold}) requires a written exception rationale (at least 10 characters).`
    );
  }

  const effectiveDecision = isException ? 'APPROVED_EXCEPTION' : decision;
  const record = {
    issueKey,
    projectKey: evaluation.projectKey,
    decision: effectiveDecision, // 'APPROVED' | 'APPROVED_EXCEPTION' | 'HOLD'
    isException,
    frameworkStandard: evaluation.framework.standard,
    thresholdAtDecision: evaluation.shipThreshold,
    rationale: cleanRationale || (decision === 'APPROVED' ? 'Verified all cross-product context checks.' : 'Placed on hold due to unresolved compliance risks.'),
    actorName: resolvedActor,
    scoreAtDecision: evaluation.score,
    verdictAtDecision: evaluation.verdict,
    riskCount: evaluation.risks.length,
    recordedAt: new Date().toISOString()
  };

  await kvs.set(`signoff:${issueKey}`, record);

  if (evaluation.projectKey) {
    const logKey = `auditlog:${evaluation.projectKey}`;
    const existing = (await kvs.get(logKey).catch(() => null)) || [];
    const updated = [record, ...existing.filter((item) => item.issueKey !== issueKey)].slice(0, 25);
    await kvs.set(logKey, updated);
  }

  return record;
}

/**
 * Creates a standardized Compliance Verification subtask under the parent Jira issue.
 */
export async function createComplianceSubtask(issueKey, summaryText) {
  const issueRes = await callJira(route`/rest/api/3/issue/${issueKey}?fields=project,summary`);
  if (!issueRes.ok) {
    throw new Error(`Could not load parent issue ${issueKey}`);
  }
  const parent = await issueRes.json();
  const projectKey = parent.fields?.project?.key;

  const metaRes = await callJira(route`/rest/api/3/issuetype/project?projectId=${parent.fields?.project?.id}`);
  let subtaskTypeId = null;
  if (metaRes.ok) {
    const types = await metaRes.json();
    const sub = types.find((t) => t.subtask === true);
    if (sub) subtaskTypeId = sub.id;
  }

  const payload = {
    fields: {
      project: { key: projectKey },
      parent: { key: issueKey },
      summary: summaryText || `[AuditReady] Verify compliance & policy evidence for ${issueKey}`,
      issuetype: subtaskTypeId ? { id: subtaskTypeId } : { name: 'Subtask' }
    }
  };

  const createRes = await callJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to create compliance subtask: ${errText}`);
  }

  return await createRes.json();
}

/**
 * Fetches recent non-subtask issues in a project and evaluates each with the full
 * cross-product engine so Radar scores match the Issue Panel and MCP 100%.
 */
export async function getProjectComplianceRadar(projectKey) {
  const jql = `project = "${projectKey}" AND issuetype not in subTaskIssueTypes() ORDER BY updated DESC`;
  const res = await callJira(
    route`/rest/api/3/search/jql?jql=${jql}&maxResults=10&fields=summary`
  );

  if (!res.ok) {
    throw new Error(`Failed to query project ${projectKey} issues (HTTP ${res.status})`);
  }

  const data = await res.json();
  const issues = data.issues || [];
  const [siteOrigin, auditLog, framework] = await Promise.all([
    resolveSiteOrigin(issues[0]?.self),
    kvs.get(`auditlog:${projectKey}`).catch(() => null),
    getProjectFramework(projectKey)
  ]);
  const safeAuditLog = auditLog || [];

  const items = await Promise.all(
    issues.map(async (issue) => {
      const ev = await evaluateIssueCompliance(issue.key);
      return {
        key: ev.issueKey,
        url: siteOrigin ? `${siteOrigin}/browse/${ev.issueKey}` : null,
        summary: ev.summary,
        status: ev.status,
        assignee: ev.assignee,
        score: ev.score,
        verdict: ev.verdict,
        riskCount: ev.risks.length,
        signoff: ev.signoff
      };
    })
  );

  const totalIssues = items.length;
  const avgScore = totalIssues > 0
    ? Math.round(items.reduce((acc, it) => acc + it.score, 0) / totalIssues)
    : 0;
  const shipCount = items.filter((it) => it.verdict === 'SHIP').length;
  const atRiskCount = items.filter((it) => it.verdict !== 'SHIP').length;
  const exceptionCount = safeAuditLog.filter((e) => e.decision === 'APPROVED_EXCEPTION').length;
  const pendingSignoffCount = items.filter((it) => !it.signoff).length;

  return {
    projectKey,
    siteOrigin,
    framework,
    frameworks: Object.values(FRAMEWORKS).map((f) => ({ id: f.id, label: f.label, standard: f.standard, shipThreshold: f.shipThreshold })),
    kpis: {
      totalIssues,
      avgScore,
      shipCount,
      atRiskCount,
      exceptionCount,
      pendingSignoffCount
    },
    items,
    auditLog: safeAuditLog
  };
}

/**
 * Assigns the issue to the current user (one-click remediation for the "no owner" gap).
 */
export async function assignIssueToCurrentUser(issueKey) {
  const meRes = await api.asUser().requestJira(route`/rest/api/3/myself`);
  if (!meRes.ok) {
    throw new Error(`Could not resolve current user (HTTP ${meRes.status})`);
  }
  const me = await meRes.json();

  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/assignee`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId: me.accountId })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to assign ${issueKey}: ${errText}`);
  }

  return { assignee: me.displayName, accountId: me.accountId };
}

/**
 * Posts an official AuditReady compliance evidence comment on the Jira issue (ADF format).
 */
export async function postAuditComment(issueKey) {
  const ev = await evaluateIssueCompliance(issueKey);

  const text = (value, marks) => ({ type: 'text', text: String(value), ...(marks ? { marks } : {}) });
  const bold = (value) => text(value, [{ type: 'strong' }]);
  const paragraph = (...content) => ({ type: 'paragraph', content });
  const bullet = (items) => ({
    type: 'bulletList',
    content: items.map((content) => ({ type: 'listItem', content: [paragraph(...content)] }))
  });

  const panelType = ev.verdict === 'SHIP' ? 'success' : ev.verdict === 'CAUTION' ? 'warning' : 'error';

  const body = {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'panel',
        attrs: { panelType },
        content: [
          paragraph(bold(`AuditReady Compliance Evidence — ${ev.verdict} (${ev.score}/100)`)),
          paragraph(text(`Framework: ${ev.framework.standard} · SHIP threshold: ${ev.shipThreshold}+ · Evaluated: ${ev.evaluatedAt}`))
        ]
      },
      paragraph(bold('Cross-product context')),
      bullet([
        [bold('Jira: '), text(`${ev.jira.blockers.length} blocker(s), ${ev.jira.openSubtasks.length}/${ev.jira.totalSubtasks} open subtask(s), owner: ${ev.assignee}`)],
        [bold('Confluence: '), text(ev.confluence.policies.length ? ev.confluence.policies.map((p) => `${p.title}${p.stale ? ' (stale)' : ''}`).join('; ') : 'No matching policy found')],
        [bold('JSM / Incidents: '), text(ev.incidents.incidents.length ? ev.incidents.incidents.map((i) => `${i.key} (${i.status})`).join(', ') : 'None open')]
      ]),
      paragraph(bold(`Identified risks (${ev.risks.length})`)),
      ev.risks.length
        ? bullet(ev.risks.map((r) => [bold(`[${r.severity}] ${r.source} (-${r.points}): `), text(r.message)]))
        : paragraph(text('No compliance gaps detected.')),
      ...(ev.pathToShip.length
        ? [
            paragraph(bold(`Path to SHIP (${ev.shipThreshold}+)`)),
            bullet(ev.pathToShip.map((p) => [text(`${p.fix} → +${p.points} pts (projected ${p.projectedScore}/100)`)]))
          ]
        : []),
      paragraph(
        bold('Sign-off: '),
        text(ev.signoff ? `${ev.signoff.decision} by ${ev.signoff.actorName} at ${ev.signoff.recordedAt} — ${ev.signoff.rationale}` : 'Pending formal compliance sign-off.')
      )
    ]
  };

  const res = await callJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to post audit comment: ${errText}`);
  }

  const created = await res.json();
  return { commentId: created.id, score: ev.score, verdict: ev.verdict };
}

/**
 * Evaluates a pre-release compliance gate across a set of Jira issue keys
 * or the latest open changes in a project. Returns ALLOW or BLOCK for IDE / CI / MCP clients.
 */
export async function evaluatePreReleaseGate({ projectKey = '', issueKeys = '' } = {}) {
  const rawKeys = Array.isArray(issueKeys)
    ? issueKeys
    : String(issueKeys || '')
        .split(/[\s,;]+/)
        .map((k) => k.trim().toUpperCase())
        .filter(Boolean);

  const uniqueKeys = [...new Set(rawKeys)].slice(0, 8);
  let targetKeys = uniqueKeys;
  let resolvedProjectKey = String(projectKey || '').trim().toUpperCase();

  if (!resolvedProjectKey && targetKeys.length > 0) {
    resolvedProjectKey = targetKeys[0].split('-')[0] || '';
  }

  if (targetKeys.length === 0) {
    if (!resolvedProjectKey) {
      throw new Error('Provide either projectKey (e.g. "FIN") or issueKeys (e.g. "FIN-1, FIN-3").');
    }

    const jql = `project = "${resolvedProjectKey}" AND statusCategory != Done AND issuetype not in subTaskIssueTypes() ORDER BY updated DESC`;
    const searchRes = await callJira(
      route`/rest/api/3/search/jql?jql=${jql}&maxResults=5&fields=summary`
    );

    if (!searchRes.ok) {
      throw new Error(`Failed to query open changes for project ${resolvedProjectKey} (HTTP ${searchRes.status})`);
    }

    const searchData = await searchRes.json();
    targetKeys = (searchData.issues || []).map((i) => i.key);
  }

  const framework = await getProjectFramework(resolvedProjectKey);

  if (targetKeys.length === 0) {
    return {
      projectKey: resolvedProjectKey,
      gateDecision: 'ALLOW',
      framework: {
        id: framework.id,
        label: framework.label,
        standard: framework.standard,
        shipThreshold: framework.shipThreshold
      },
      evaluatedCount: 0,
      averageScore: 100,
      readyIssues: [],
      blockingIssues: [],
      errors: [],
      summary: `No open non-subtask changes found in ${resolvedProjectKey}. Release gate is ALLOW.`,
      evaluatedAt: new Date().toISOString()
    };
  }

  const settled = await Promise.all(
    targetKeys.map(async (key) => {
      try {
        const ev = await evaluateIssueCompliance(key);
        return { ok: true, ev };
      } catch (err) {
        return { ok: false, key, error: err.message };
      }
    })
  );

  const evaluated = settled.filter((r) => r.ok).map((r) => r.ev);
  const errors = settled.filter((r) => !r.ok).map((r) => ({ issueKey: r.key, error: r.error }));

  const readyIssues = [];
  const blockingIssues = [];

  for (const ev of evaluated) {
    const signoffDecision = ev.signoff?.decision || null;
    const isStaleSignoff = Boolean(ev.signoff?.stale);
    const isExplicitHold = signoffDecision === 'HOLD';
    const isValidApproval =
      !isStaleSignoff &&
      (signoffDecision === 'APPROVED_EXCEPTION' ||
        (signoffDecision === 'APPROVED' && ev.score >= ev.shipThreshold));
    const passesThreshold = ev.score >= ev.shipThreshold;
    const passesGate = !isExplicitHold && !isStaleSignoff && (passesThreshold || isValidApproval);

    const itemSummary = {
      issueKey: ev.issueKey,
      summary: ev.summary,
      score: ev.score,
      threshold: ev.shipThreshold,
      verdict: ev.verdict,
      signoffDecision,
      signoffStale: isStaleSignoff,
      risksCount: ev.risks.length,
      pathToShip: ev.pathToShip
    };

    if (passesGate) {
      readyIssues.push({
        ...itemSummary,
        reason: isValidApproval && !passesThreshold ? `Passed via ${signoffDecision}` : `Meets ${ev.framework.standard} threshold (${ev.shipThreshold}+)`
      });
    } else {
      blockingIssues.push({
        ...itemSummary,
        reason: isExplicitHold
          ? `Explicitly placed on HOLD by ${ev.signoff.actorName}`
          : isStaleSignoff
            ? ev.signoff.staleReason
            : `Score ${ev.score}/100 is below ${ev.framework.standard} threshold (${ev.shipThreshold}+) with no approved exception`,
        risks: ev.risks
      });
    }
  }

  const averageScore = evaluated.length > 0
    ? Math.round(evaluated.reduce((sum, ev) => sum + ev.score, 0) / evaluated.length)
    : 0;

  const gateDecision = evaluated.length > 0 && blockingIssues.length === 0 && errors.length === 0
    ? 'ALLOW'
    : 'BLOCK';

  const summary =
    gateDecision === 'ALLOW'
      ? `Release gate ALLOWED for ${resolvedProjectKey || 'selected issues'}: all ${readyIssues.length} change(s) satisfy ${framework.standard} (avg score ${averageScore}/100).`
      : `Release gate BLOCKED for ${resolvedProjectKey || 'selected issues'}: ${blockingIssues.length} of ${evaluated.length} change(s) failed ${framework.standard} (${framework.shipThreshold}+ threshold)${errors.length ? ` and ${errors.length} could not be evaluated` : ''}. Resolve blocking items or record an approved exception before shipping.`;

  return {
    projectKey: resolvedProjectKey,
    gateDecision,
    framework: {
      id: framework.id,
      label: framework.label,
      standard: framework.standard,
      shipThreshold: framework.shipThreshold
    },
    evaluatedCount: evaluated.length,
    averageScore,
    readyIssues,
    blockingIssues,
    errors,
    summary,
    evaluatedAt: new Date().toISOString()
  };
}
