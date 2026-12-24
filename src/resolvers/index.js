import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import {
  evaluateIssueCompliance,
  recordComplianceSignoff,
  createComplianceSubtask,
  getProjectComplianceRadar,
  setProjectFramework,
  assignIssueToCurrentUser,
  postAuditComment
} from '../services/contextEngine';
import { generateAuditEvidenceHandler } from '../actions/complianceActions';

const resolver = new Resolver();

resolver.define('getComplianceContext', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error('No issueKey found in request context.');
  }
  return await evaluateIssueCompliance(issueKey);
});

resolver.define('recordSignoff', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  const { decision, rationale } = req.payload || {};
  if (!issueKey || !decision) {
    throw new Error('issueKey and decision are required.');
  }

  let actorName = 'Jira Reviewer';
  try {
    const meRes = await api.asUser().requestJira(route`/rest/api/3/myself`);
    if (meRes.ok) {
      const me = await meRes.json();
      actorName = me.displayName || actorName;
    }
  } catch (_) {
    // Keep fallback actorName
  }

  return await recordComplianceSignoff({
    issueKey,
    decision,
    rationale,
    actorName
  });
});

resolver.define('createComplianceTask', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  const summaryText = req.payload?.summaryText;
  if (!issueKey) {
    throw new Error('No issueKey found in request context.');
  }
  return await createComplianceSubtask(issueKey, summaryText);
});

resolver.define('getAuditEvidence', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error('No issueKey found in request context.');
  }
  return await generateAuditEvidenceHandler({ issueKey });
});

resolver.define('getProjectRadar', async (req) => {
  const projectKey = req.payload?.projectKey || req.context?.extension?.project?.key;
  if (!projectKey) {
    throw new Error('No projectKey found in request context.');
  }
  return await getProjectComplianceRadar(projectKey);
});

resolver.define('setFramework', async (req) => {
  const projectKey = req.payload?.projectKey || req.context?.extension?.project?.key;
  const frameworkId = req.payload?.frameworkId;
  if (!projectKey || !frameworkId) {
    throw new Error('projectKey and frameworkId are required.');
  }
  return await setProjectFramework(projectKey, frameworkId);
});

resolver.define('assignToMe', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error('No issueKey found in request context.');
  }
  return await assignIssueToCurrentUser(issueKey);
});

resolver.define('postAuditComment', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error('No issueKey found in request context.');
  }
  return await postAuditComment(issueKey);
});

export const handler = resolver.getDefinitions();
