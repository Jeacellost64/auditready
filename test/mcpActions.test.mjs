import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

// In-memory KVS and mock Jira/Confluence state
const kvsStore = new Map();
const apiCalls = [];

const mockState = {
  issues: {
    'FIN-1': {
      key: 'FIN-1',
      self: 'https://example.atlassian.net/rest/api/3/issue/10001',
      fields: {
        summary: 'Actualizar flujo de verificación KYC en pagos',
        description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'KYC validation update' }] }] },
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        priority: { name: 'High' },
        issuetype: { name: 'Task' },
        assignee: { displayName: 'Joel Elizalde' },
        labels: ['KYC'],
        components: [],
        subtasks: [
          { key: 'FIN-2', fields: { summary: '[AuditReady] Verify compliance', status: { name: 'Open', statusCategory: { key: 'new' } } } }
        ],
        issuelinks: [],
        project: { id: '10000', key: 'FIN', name: 'FinTech Compliance' },
        updated: '2026-12-10T10:00:00.000Z'
      }
    },
    'FIN-4': {
      key: 'FIN-4',
      self: 'https://example.atlassian.net/rest/api/3/issue/10004',
      fields: {
        summary: 'Enable audit log retention',
        description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Retention policy' }] }] },
        status: { name: 'Ready', statusCategory: { key: 'indeterminate' } },
        priority: { name: 'Medium' },
        issuetype: { name: 'Task' },
        assignee: { displayName: 'Joel Elizalde' },
        labels: ['audit'],
        components: [],
        subtasks: [],
        issuelinks: [],
        project: { id: '10000', key: 'FIN', name: 'FinTech Compliance' },
        updated: '2026-12-10T11:00:00.000Z'
      }
    }
  }
};

function makeResponse(ok, data, status = 200) {
  return {
    ok,
    status,
    json: async () => data,
    text: async () => (typeof data === 'string' ? data : JSON.stringify(data))
  };
}

globalThis.__FORGE_TEST_MOCK__ = {
  kvs: {
    get: async (k) => (kvsStore.has(k) ? kvsStore.get(k) : null),
    set: async (k, v) => { kvsStore.set(k, v); }
  },
  route: (strings, ...values) =>
    strings.reduce((acc, s, i) => acc + s + (i < values.length ? String(values[i]) : ''), ''),
  api: {
    asUser: () => ({
      requestJira: async (url, options = {}) => {
        const method = options.method || 'GET';
        apiCalls.push({ product: 'jira', method, url, body: options.body ? JSON.parse(options.body) : null });

        if (method === 'GET' && url === '/rest/api/3/serverInfo') {
          return makeResponse(true, { baseUrl: 'https://example.atlassian.net' });
        }

        if (method === 'GET' && url === '/rest/api/3/myself') {
          return makeResponse(true, { accountId: 'acc-1', displayName: 'Joel Elizalde' });
        }

        if (method === 'GET' && url.startsWith('/rest/api/3/issue/')) {
          const key = url.replace('/rest/api/3/issue/', '').split('?')[0];
          const issue = mockState.issues[key];
          return issue ? makeResponse(true, issue, 200) : makeResponse(false, 'Not Found', 404);
        }

        if (method === 'GET' && url.startsWith('/rest/api/3/search/jql')) {
          if (url.includes('project = "FIN"')) {
            return makeResponse(true, { issues: [{ key: 'FIN-1' }, { key: 'FIN-4' }] });
          }
          if (url.includes('FIN-1')) {
            return makeResponse(true, {
              issues: [
                {
                  key: 'FIN-3',
                  fields: {
                    summary: 'Fallo en validación KYC de pagos',
                    issuetype: { name: 'Incident' },
                    status: { name: 'Open' },
                    priority: { name: 'High' }
                  }
                }
              ]
            });
          }
          if (url.includes('FIN-4')) {
            // Return FIN-1 (normal Task, Medium priority) to ensure it is NOT falsely flagged as an incident
            return makeResponse(true, {
              issues: [
                {
                  key: 'FIN-1',
                  fields: {
                    summary: 'Actualizar flujo de verificación KYC en pagos',
                    issuetype: { name: 'Task' },
                    status: { name: 'In Progress' },
                    priority: { name: 'Medium' }
                  }
                }
              ]
            });
          }
          return makeResponse(true, { issues: [] });
        }

        if (method === 'GET' && url.startsWith('/rest/api/3/issuetype/project')) {
          return makeResponse(true, [{ id: '10010', name: 'Subtask', subtask: true }]);
        }

        if (method === 'POST' && url === '/rest/api/3/issue') {
          return makeResponse(true, { id: '10099', key: 'FIN-99' }, 201);
        }

        if (method === 'POST' && url.endsWith('/comment')) {
          return makeResponse(true, { id: '5001' }, 201);
        }

        return makeResponse(false, `Unhandled Jira route: ${method} ${url}`, 404);
      },
      requestConfluence: async (url) => {
        apiCalls.push({ product: 'confluence', method: 'GET', url });
        return makeResponse(true, {
          results: [
            {
              content: { id: '360648', title: 'Política KYC y Verificación de Pagos' },
              resultGlobalContainer: { title: 'Compliance' },
              url: '/spaces/COMP/pages/360648',
              lastModified: new Date().toISOString()
            }
          ]
        });
      }
    }),
    asApp: () => globalThis.__FORGE_TEST_MOCK__.api.asUser()
  }
};

// Register Node module hooks to resolve extensionless local imports and mock @forge/* packages
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@forge/api') {
      return { url: 'mock://forge-api', shortCircuit: true };
    }
    if (specifier === '@forge/kvs') {
      return { url: 'mock://forge-kvs', shortCircuit: true };
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
      const parentDir = path.dirname(new URL(context.parentURL).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
      return { url: pathToFileURL(path.resolve(parentDir, `${specifier}.js`)).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://forge-api') {
      return {
        format: 'module',
        source: 'export const route = globalThis.__FORGE_TEST_MOCK__.route; export default globalThis.__FORGE_TEST_MOCK__.api;',
        shortCircuit: true
      };
    }
    if (url === 'mock://forge-kvs') {
      return {
        format: 'module',
        source: 'export const kvs = globalThis.__FORGE_TEST_MOCK__.kvs;',
        shortCircuit: true
      };
    }
    return nextLoad(url, context);
  }
});

const {
  evaluateComplianceHandler,
  generateAuditEvidenceHandler,
  recordSignoffHandler,
  preReleaseGateHandler,
  createSubtaskActionHandler,
  postAuditCommentActionHandler
} = await import('../src/actions/complianceActions.js');
const { getProjectComplianceRadar } = await import('../src/services/contextEngine.js');

test('1. evaluate-compliance calculates cross-product score under FinTech framework', async () => {
  kvsStore.clear();
  kvsStore.set('framework:FIN', 'FINTECH');

  const missing = await evaluateComplianceHandler({});
  assert.ok(missing.error);

  const res = await evaluateComplianceHandler({ issueKey: 'fin-1' });
  assert.equal(res.issueKey, 'FIN-1');
  assert.equal(res.confidenceScore, 75);
  assert.equal(res.verdict, 'CAUTION');
  assert.equal(res.shipThreshold, 85);
  assert.equal(res.framework, 'PCI DSS v4.0 · KYC / AML');
  assert.equal(res.matchingPolicies.length, 1);
  assert.equal(res.relatedOpenIncidents.length, 1);
  assert.equal(res.relatedOpenIncidents[0].url, 'https://example.atlassian.net/browse/FIN-3');
  assert.equal(res.openSubtasks[0].url, 'https://example.atlassian.net/browse/FIN-2');
  assert.equal(res.pathToShip.length, 1);
  assert.equal(res.pathToShip[0].projectedScore, 90);
});

test('2. pre-release-gate returns BLOCK when an issue fails threshold and ALLOW after exception sign-off', async () => {
  const missing = await preReleaseGateHandler({});
  assert.equal(missing.gateDecision, 'BLOCK');
  assert.ok(missing.error);

  const blocked = await preReleaseGateHandler({ projectKey: 'FIN' });
  assert.equal(blocked.gateDecision, 'BLOCK');
  assert.equal(blocked.evaluatedCount, 2);
  assert.equal(blocked.blockingIssues.length, 1);
  assert.equal(blocked.blockingIssues[0].issueKey, 'FIN-1');
  assert.equal(blocked.readyIssues.length, 1);
  assert.equal(blocked.readyIssues[0].issueKey, 'FIN-4');

  // Short rationale must be rejected by exception governance
  const rejected = await recordSignoffHandler({
    issueKey: 'FIN-1',
    decision: 'APPROVED',
    rationale: 'ok'
  });
  assert.equal(rejected.saved, false);
  assert.match(rejected.error, /at least 10 characters/i);

  // Valid rationale logs APPROVED_EXCEPTION and resolves real OAuth actorName
  const approved = await recordSignoffHandler({
    issueKey: 'FIN-1',
    decision: 'APPROVED',
    rationale: 'Executive waiver approved with compensating KYC monitoring.'
  });
  assert.equal(approved.saved, true);
  assert.equal(approved.record.decision, 'APPROVED_EXCEPTION');
  assert.equal(approved.record.isException, true);
  assert.equal(approved.record.actorName, 'Joel Elizalde');

  // Now the pre-release gate ALLOWS the release!
  const allowed = await preReleaseGateHandler({ issueKeys: 'FIN-1, FIN-4' });
  assert.equal(allowed.gateDecision, 'ALLOW');
  assert.equal(allowed.blockingIssues.length, 0);
  assert.equal(allowed.readyIssues.length, 2);
});

test('3. pre-release-gate BLOCKS if an issue is explicitly placed on HOLD even at 100/100', async () => {
  const hold = await recordSignoffHandler({
    issueKey: 'FIN-4',
    decision: 'HOLD',
    rationale: 'Waiting for legal sign-off'
  });
  assert.equal(hold.saved, true);
  assert.equal(hold.record.decision, 'HOLD');

  const gate = await preReleaseGateHandler({ issueKeys: 'FIN-4' });
  assert.equal(gate.gateDecision, 'BLOCK');
  assert.equal(gate.blockingIssues.length, 1);
  assert.match(gate.blockingIssues[0].reason, /HOLD/);
});

test('4. generate-audit-evidence returns complete Markdown evidence package', async () => {
  const res = await generateAuditEvidenceHandler({ issueKey: 'FIN-1' });
  assert.equal(res.issueKey, 'FIN-1');
  assert.equal(res.confidenceScore, 75);
  assert.match(res.evidenceMarkdown, /# AuditReady Compliance Evidence Package — FIN-1/);
  assert.match(res.evidenceMarkdown, /PCI DSS v4\.0 · KYC \/ AML/);
  assert.match(res.evidenceMarkdown, /APPROVED_EXCEPTION/);
  assert.match(res.evidenceMarkdown, /Política KYC y Verificación de Pagos/);
});

test('5. create-compliance-subtask creates a subtask under parent issue', async () => {
  const res = await createSubtaskActionHandler({
    issueKey: 'FIN-1',
    summary: '[AuditReady] Attach KYC pen-test evidence'
  });
  assert.equal(res.created, true);
  assert.equal(res.parentIssueKey, 'FIN-1');
  assert.equal(res.subtaskKey, 'FIN-99');

  const postCall = apiCalls.find((c) => c.method === 'POST' && c.url === '/rest/api/3/issue');
  assert.ok(postCall);
  assert.equal(postCall.body.fields.parent.key, 'FIN-1');
  assert.equal(postCall.body.fields.issuetype.id, '10010');
});

test('6. post-audit-comment stamps formatted ADF compliance panel onto Jira issue', async () => {
  const res = await postAuditCommentActionHandler({ issueKey: 'FIN-1' });
  assert.equal(res.posted, true);
  assert.equal(res.issueKey, 'FIN-1');
  assert.equal(res.commentId, '5001');
  assert.equal(res.confidenceScore, 75);
  assert.equal(res.verdict, 'CAUTION');

  const commentCall = apiCalls.find((c) => c.method === 'POST' && c.url === '/rest/api/3/issue/FIN-1/comment');
  assert.ok(commentCall);
  assert.equal(commentCall.body.body.type, 'doc');
  assert.equal(commentCall.body.body.content[0].type, 'panel');
  assert.equal(commentCall.body.body.content[0].attrs.panelType, 'warning');
});

test('7. stale sign-off is flagged and blocks pre-release-gate if score drops below threshold', async () => {
  // Simulate FIN-4 having been APPROVED at 100/100, while FIN-4 currently scores 75/100? Wait:
  // FIN-4 scores 100/100 (normal FIN-1 task is filtered out as non-incident).
  // Verify Radar matches evaluate-compliance 100%, and simulate a stale approval on FIN-1:
  kvsStore.set('signoff:FIN-1', {
    issueKey: 'FIN-1',
    projectKey: 'FIN',
    decision: 'APPROVED',
    scoreAtDecision: 90,
    actorName: 'Joel Elizalde',
    rationale: 'Approved before incident FIN-3 occurred',
    recordedAt: '2026-12-10T09:00:00.000Z'
  });

  const evalRes = await evaluateComplianceHandler({ issueKey: 'FIN-1' });
  assert.equal(evalRes.recordedSignoff.stale, true);
  assert.match(evalRes.recordedSignoff.staleReason, /90 → 75/);

  const gate = await preReleaseGateHandler({ issueKeys: 'FIN-1' });
  assert.equal(gate.gateDecision, 'BLOCK');
  assert.equal(gate.blockingIssues[0].signoffStale, true);

  const radar = await getProjectComplianceRadar('FIN');
  const fin1Radar = radar.items.find((i) => i.key === 'FIN-1');
  assert.equal(fin1Radar.score, evalRes.confidenceScore);
});
