import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Link,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  TextArea
} from '@forge/react';
import { invoke } from '@forge/bridge';

const VERDICT_APPEARANCE = {
  SHIP: 'success',
  CAUTION: 'moved',
  HOLD: 'removed'
};

const SEVERITY_APPEARANCE = {
  HIGH: 'removed',
  MEDIUM: 'moved',
  LOW: 'default'
};

const App = () => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [rationale, setRationale] = useState('');
  const [evidenceReport, setEvidenceReport] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState(null);

  const loadContext = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await invoke('getComplianceContext');
      setData(result);
    } catch (err) {
      setError(err.message || 'Could not evaluate issue compliance context.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const handleSignoff = async (decision) => {
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const saved = await invoke('recordSignoff', { decision, rationale });
      setData((prev) => (prev ? { ...prev, signoff: saved } : prev));
      setRationale('');
      setActionFeedback({
        appearance: saved.decision === 'APPROVED' ? 'success' : 'warning',
        title:
          saved.decision === 'APPROVED'
            ? 'Compliance Sign-Off Recorded'
            : saved.decision === 'APPROVED_EXCEPTION'
              ? 'Exception Approval Recorded'
              : 'Change Placed on Hold',
        body: `Recorded by ${saved.actorName} at score ${saved.scoreAtDecision}/100.`
      });
    } catch (err) {
      setActionFeedback({
        appearance: 'error',
        title: 'Failed to record sign-off',
        body: err.message
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateSubtask = async () => {
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const created = await invoke('createComplianceTask', {});
      setActionFeedback({
        appearance: 'success',
        title: 'Compliance Subtask Created',
        body: `Created ${created.key}. Refreshing context...`
      });
      await loadContext();
    } catch (err) {
      setActionFeedback({
        appearance: 'error',
        title: 'Could not create subtask',
        body: err.message
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleGenerateEvidence = async () => {
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await invoke('getAuditEvidence');
      setEvidenceReport(res.evidenceMarkdown || '');
    } catch (err) {
      setActionFeedback({
        appearance: 'error',
        title: 'Could not generate evidence report',
        body: err.message
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleAssignToMe = async () => {
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await invoke('assignToMe');
      setActionFeedback({
        appearance: 'success',
        title: 'Owner Assigned',
        body: `${res.assignee} is now the accountable owner. Recalculating score...`
      });
      await loadContext();
    } catch (err) {
      setActionFeedback({ appearance: 'error', title: 'Could not assign owner', body: err.message });
    } finally {
      setActionBusy(false);
    }
  };

  const handlePostComment = async () => {
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await invoke('postAuditComment');
      setActionFeedback({
        appearance: 'success',
        title: 'Audit Comment Posted to Jira',
        body: `Official evidence (${res.verdict} · ${res.score}/100) was added to the issue's comment history.`
      });
    } catch (err) {
      setActionFeedback({ appearance: 'error', title: 'Could not post audit comment', body: err.message });
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <Box padding="space.200">
        <Inline space="space.100" alignBlock="center">
          <Spinner size="medium" />
          <Text>Scanning Jira, Confluence, and JSM context...</Text>
        </Inline>
      </Box>
    );
  }

  if (error) {
    return (
      <SectionMessage appearance="error" title="AuditReady Error">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (!data) return null;

  const jiraGapCount = data.risks.filter((r) => r.source === 'Jira').length;
  const policyCount = data.confluence.policies.length;
  const incidentCount = data.incidents.incidents.length;

  return (
    <Stack space="space.200">
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center">
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center">
              <Heading size="medium">Confidence Score: {data.score}/100</Heading>
              <Lozenge appearance={VERDICT_APPEARANCE[data.verdict] || 'default'} isBold>
                {data.verdict}
              </Lozenge>
            </Inline>
            <Text>{data.verdictLabel}</Text>
          </Stack>
          <Button appearance="subtle" onClick={loadContext} isDisabled={actionBusy}>
            Refresh Context
          </Button>
        </Inline>

        <ProgressBar
          ariaLabel="AuditReady Confidence Score"
          value={data.score / 100}
          appearance={data.verdict === 'SHIP' ? 'success' : 'default'}
        />

        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance="new">{data.framework?.label || 'General Governance'}</Lozenge>
            <Text>SHIP threshold: {data.shipThreshold}+</Text>
          </Inline>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={jiraGapCount === 0 ? 'success' : 'moved'}>
              Jira: {jiraGapCount === 0 ? 'Clean' : `${jiraGapCount} gap(s)`}
            </Lozenge>
            <Lozenge appearance={!data.confluence.available ? 'default' : policyCount > 0 ? 'success' : 'removed'}>
              Confluence: {policyCount} policy
            </Lozenge>
            <Lozenge appearance={incidentCount === 0 ? 'success' : 'removed'}>
              JSM: {incidentCount} incident(s)
            </Lozenge>
          </Inline>
        </Inline>
      </Stack>

      {actionFeedback && (
        <SectionMessage appearance={actionFeedback.appearance} title={actionFeedback.title}>
          <Text>{actionFeedback.body}</Text>
        </SectionMessage>
      )}

      {data.signoff && (
        <SectionMessage
          appearance={data.signoff.decision === 'APPROVED' && !data.signoff.stale ? 'success' : 'warning'}
          title={
            data.signoff.stale
              ? 'Stale Audit Approval — Re-Verification Required'
              : `Latest Audit Decision: ${data.signoff.decision === 'APPROVED_EXCEPTION' ? 'APPROVED (EXCEPTION)' : data.signoff.decision}`
          }
        >
          <Text>
            By <Strong>{data.signoff.actorName}</Strong> (Score {data.signoff.scoreAtDecision}/100) — {data.signoff.staleReason || data.signoff.rationale}
          </Text>
        </SectionMessage>
      )}

      <Tabs id="auditready-tabs">
        <TabList>
          <Tab>Risks ({data.risks.length})</Tab>
          <Tab>Policies ({policyCount})</Tab>
          <Tab>Incidents & Blockers ({data.jira.blockers.length + incidentCount})</Tab>
          <Tab>Sign-Off</Tab>
        </TabList>

        <TabPanel>
          <Stack space="space.150">
            {data.risks.length === 0 ? (
              <SectionMessage appearance="success" title="No Compliance Gaps Detected">
                <Text>All cross-product checks across Jira, Confluence, and JSM passed.</Text>
              </SectionMessage>
            ) : (
              data.risks.map((risk, idx) => (
                <Box key={idx} padding="space.100" backgroundColor="color.background.neutral">
                  <Inline spread="space-between" alignBlock="center">
                    <Inline space="space.100" alignBlock="center">
                      <Lozenge appearance={SEVERITY_APPEARANCE[risk.severity] || 'default'}>
                        {risk.severity}
                      </Lozenge>
                      <Lozenge appearance="inprogress">{risk.source}</Lozenge>
                      <Text>{risk.message}</Text>
                    </Inline>
                    <Inline space="space.100" alignBlock="center">
                      <Lozenge appearance="removed">-{risk.points} pts</Lozenge>
                      {risk.fixAction === 'ASSIGN_TO_ME' && (
                        <Button appearance="primary" spacing="compact" onClick={handleAssignToMe} isDisabled={actionBusy}>
                          Assign to Me
                        </Button>
                      )}
                    </Inline>
                  </Inline>
                </Box>
              ))
            )}
            {data.pathToShip && data.pathToShip.length > 0 && (
              <SectionMessage appearance="discovery" title={`Path to SHIP (${data.shipThreshold}+): ${data.pathToShip.length} fix(es) needed`}>
                <Stack space="space.050">
                  {data.pathToShip.map((step, i) => (
                    <Text key={i}>
                      {i + 1}. {step.fix} <Strong>+{step.points} pts</Strong> → {step.projectedScore}/100
                    </Text>
                  ))}
                </Stack>
              </SectionMessage>
            )}
            <Inline space="space.100">
              <Button appearance="default" onClick={handleCreateSubtask} isDisabled={actionBusy}>
                + Create Compliance Verification Subtask
              </Button>
            </Inline>
          </Stack>
        </TabPanel>

        <TabPanel>
          <Stack space="space.100">
            <Text>
              Keywords matched: <Strong>{data.keywords.join(', ') || 'policy'}</Strong>
            </Text>
            {!data.confluence.available ? (
              <SectionMessage appearance="information" title="Confluence Unavailable">
                <Text>Could not query Confluence pages ({data.confluence.error || 'no access'}).</Text>
              </SectionMessage>
            ) : policyCount === 0 ? (
              <SectionMessage appearance="warning" title="No Matching Policy Found">
                <Text>No SOP or compliance page in Confluence matched this change.</Text>
              </SectionMessage>
            ) : (
              data.confluence.policies.map((policy) => (
                <Box key={policy.id} padding="space.100" backgroundColor="color.background.neutral">
                  <Inline spread="space-between" alignBlock="center">
                    <Stack space="space.025">
                      <Text>
                        {policy.url ? (
                          <Link href={policy.url} openNewTab>
                            <Strong>{policy.title}</Strong>
                          </Link>
                        ) : (
                          <Strong>{policy.title}</Strong>
                        )}
                      </Text>
                      <Text>Space: {policy.space}</Text>
                    </Stack>
                    <Lozenge appearance={policy.stale ? 'moved' : 'success'}>
                      {policy.stale ? `Stale (${policy.ageDays}d)` : 'Current'}
                    </Lozenge>
                  </Inline>
                </Box>
              ))
            )}
          </Stack>
        </TabPanel>

        <TabPanel>
          <Stack space="space.150">
            <Heading size="small">Jira Blocking Issues ({data.jira.blockers.length})</Heading>
            {data.jira.blockers.length === 0 ? (
              <Text>No active blocking issues in Jira.</Text>
            ) : (
              data.jira.blockers.map((b) => (
                <Box key={b.key} padding="space.100" backgroundColor="color.background.neutral">
                  <Text>
                    {b.url ? (
                      <Link href={b.url} openNewTab><Strong>{b.key}</Strong></Link>
                    ) : (
                      <Strong>{b.key}</Strong>
                    )}{' '}
                    — {b.summary} ({b.status})
                  </Text>
                </Box>
              ))
            )}

            <Heading size="small">Open Related JSM / High-Priority Incidents ({incidentCount})</Heading>
            {incidentCount === 0 ? (
              <Text>No open related incidents found.</Text>
            ) : (
              data.incidents.incidents.map((inc) => (
                <Box key={inc.key} padding="space.100" backgroundColor="color.background.neutral">
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance="removed">{inc.priority}</Lozenge>
                    <Text>
                      {inc.url ? (
                        <Link href={inc.url} openNewTab><Strong>{inc.key}</Strong></Link>
                      ) : (
                        <Strong>{inc.key}</Strong>
                      )}{' '}
                      — {inc.summary} ({inc.status})
                    </Text>
                  </Inline>
                </Box>
              ))
            )}
          </Stack>
        </TabPanel>

        <TabPanel>
          <Stack space="space.150">
            <Text>
              Record an auditable compliance decision for <Strong>{data.issueKey}</Strong>.
            </Text>
            {data.score < data.shipThreshold && (
              <SectionMessage
                appearance="warning"
                title={`Below ${data.framework?.standard || 'SHIP'} threshold (${data.score}/${data.shipThreshold})`}
              >
                <Text>
                  Approving below the threshold requires a written exception justification (at least 10 characters) and will be logged as an <Strong>Exception</Strong> in the audit trail.
                </Text>
              </SectionMessage>
            )}
            <TextArea
              name="rationale"
              placeholder={
                data.score < data.shipThreshold
                  ? 'Required for exception approval: explain risk mitigation or executive waiver...'
                  : 'Enter audit rationale, policy reference, or hold reason...'
              }
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
            />
            <Inline space="space.100" shouldWrap>
              <Button
                appearance={data.score < data.shipThreshold ? 'warning' : 'primary'}
                onClick={() => handleSignoff('APPROVED')}
                isDisabled={actionBusy || (data.score < data.shipThreshold && rationale.trim().length < 10)}
              >
                {data.score < data.shipThreshold ? 'Approve with Exception' : 'Approve & Record Evidence'}
              </Button>
              <Button
                appearance="danger"
                onClick={() => handleSignoff('HOLD')}
                isDisabled={actionBusy}
              >
                Place on Hold
              </Button>
              <Button
                appearance="default"
                onClick={handleGenerateEvidence}
                isDisabled={actionBusy}
              >
                Generate Audit Evidence Report
              </Button>
              <Button
                appearance="default"
                onClick={handlePostComment}
                isDisabled={actionBusy}
              >
                Post Audit Comment to Jira
              </Button>
            </Inline>
            {evidenceReport && (
              <Stack space="space.100">
                <Heading size="small">Audit Evidence Package (Markdown)</Heading>
                <TextArea
                  name="evidenceReport"
                  value={evidenceReport}
                  isReadOnly
                  minimumRows={8}
                />
              </Stack>
            )}
          </Stack>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
