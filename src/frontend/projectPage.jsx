import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Text,
  TextArea
} from '@forge/react';
import { invoke } from '@forge/bridge';

const VERDICT_APPEARANCE = {
  SHIP: 'success',
  CAUTION: 'moved',
  HOLD: 'removed'
};

function formatAuditExport(radar, format) {
  if (!radar) return '';
  if (format === 'csv') {
    const header = 'IssueKey,Decision,Score,Verdict,Framework,Actor,RecordedAt,Rationale';
    const rows = radar.auditLog.map((e) => {
      const safeRationale = String(e.rationale || '').replace(/"/g, '""');
      const safeActor = String(e.actorName || '').replace(/"/g, '""');
      const safeFw = String(e.frameworkStandard || radar.framework?.standard || '').replace(/"/g, '""');
      return `${e.issueKey},${e.decision},${e.scoreAtDecision},${e.verdictAtDecision},"${safeFw}","${safeActor}",${e.recordedAt},"${safeRationale}"`;
    });
    return [header, ...rows].join('\n');
  }

  const lines = [
    `# AuditReady Compliance Audit Log — Project ${radar.projectKey}`,
    `- **Framework:** ${radar.framework?.label} (${radar.framework?.standard})`,
    `- **SHIP Threshold:** ${radar.framework?.shipThreshold}+`,
    `- **Average Confidence Score:** ${radar.kpis?.avgScore ?? 0}/100`,
    `- **SHIP / At Risk / Exceptions:** ${radar.kpis?.shipCount ?? 0} / ${radar.kpis?.atRiskCount ?? 0} / ${radar.kpis?.exceptionCount ?? 0}`,
    '',
    '## Recorded Sign-Offs & Exceptions',
    ...(radar.auditLog.length === 0
      ? ['- No sign-offs recorded yet.']
      : radar.auditLog.map(
          (e) =>
            `- **${e.issueKey}** · \`${e.decision}\` · Score **${e.scoreAtDecision}/100** (${e.verdictAtDecision}) · By ${e.actorName} at ${e.recordedAt} — ${e.rationale}`
        ))
  ];
  return lines.join('\n');
}

const ProjectRadar = () => {
  const [radar, setRadar] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [savingFramework, setSavingFramework] = useState(false);
  const [frameworkMsg, setFrameworkMsg] = useState(null);
  const [filter, setFilter] = useState('ALL');
  const [exportFormat, setExportFormat] = useState(null);

  const loadRadar = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await invoke('getProjectRadar');
      setRadar(result);
    } catch (err) {
      setError(err.message || 'Could not load project compliance radar.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRadar();
  }, [loadRadar]);

  const handleFrameworkChange = async (option) => {
    if (!option) return;
    setSavingFramework(true);
    setFrameworkMsg(null);
    try {
      const fw = await invoke('setFramework', { frameworkId: option.value });
      setFrameworkMsg(`Framework set to ${fw.label}. SHIP threshold is now ${fw.shipThreshold}+.`);
      await loadRadar();
    } catch (err) {
      setFrameworkMsg(`Error: ${err.message}`);
    } finally {
      setSavingFramework(false);
    }
  };

  if (loading) {
    return (
      <Box padding="space.300">
        <Inline space="space.100" alignBlock="center">
          <Spinner size="medium" />
          <Text>Loading AuditReady Compliance Radar...</Text>
        </Inline>
      </Box>
    );
  }

  if (error) {
    return (
      <SectionMessage appearance="error" title="AuditReady Radar Error">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (!radar) return null;

  const kpis = radar.kpis || {
    totalIssues: radar.items.length,
    avgScore: 0,
    shipCount: 0,
    atRiskCount: 0,
    exceptionCount: 0,
    pendingSignoffCount: 0
  };

  const filteredItems = radar.items.filter((item) => {
    if (filter === 'AT_RISK') return item.verdict !== 'SHIP';
    if (filter === 'EXCEPTIONS') return item.signoff?.decision === 'APPROVED_EXCEPTION';
    if (filter === 'PENDING') return !item.signoff;
    return true;
  });

  const head = {
    cells: [
      { key: 'key', content: 'Issue' },
      { key: 'summary', content: 'Summary' },
      { key: 'assignee', content: 'Owner' },
      { key: 'score', content: 'Confidence' },
      { key: 'verdict', content: 'Verdict' },
      { key: 'signoff', content: 'Audit Sign-Off' }
    ]
  };

  const rows = filteredItems.map((item) => ({
    key: item.key,
    cells: [
      {
        key: 'key',
        content: item.url ? (
          <Link href={item.url} openNewTab><Strong>{item.key}</Strong></Link>
        ) : (
          <Strong>{item.key}</Strong>
        )
      },
      { key: 'summary', content: item.summary },
      { key: 'assignee', content: item.assignee },
      { key: 'score', content: `${item.score}/100` },
      {
        key: 'verdict',
        content: (
          <Lozenge appearance={VERDICT_APPEARANCE[item.verdict] || 'default'} isBold>
            {item.verdict}
          </Lozenge>
        )
      },
      {
        key: 'signoff',
        content: item.signoff ? (
          <Lozenge
            appearance={
              item.signoff.decision === 'APPROVED'
                ? 'success'
                : item.signoff.decision === 'APPROVED_EXCEPTION'
                  ? 'moved'
                  : 'removed'
            }
          >
            {item.signoff.decision === 'APPROVED_EXCEPTION' ? 'EXCEPTION' : item.signoff.decision}
          </Lozenge>
        ) : (
          <Lozenge appearance="default">PENDING</Lozenge>
        )
      }
    ]
  }));

  return (
    <Box padding="space.200">
      <Stack space="space.250">
        <Inline spread="space-between" alignBlock="center">
          <Stack space="space.050">
            <Heading size="large">AuditReady — Compliance Radar ({radar.projectKey})</Heading>
            <Text>Live governance readiness, regulatory thresholds, and auditable sign-offs.</Text>
          </Stack>
          <Button appearance="primary" onClick={loadRadar}>
            Refresh Radar
          </Button>
        </Inline>

        <Inline space="space.150" shouldWrap>
          <Box padding="space.150" backgroundColor="color.background.neutral">
            <Stack space="space.050">
              <Text>Avg Confidence Score</Text>
              <Heading size="medium">{kpis.avgScore}/100</Heading>
              <ProgressBar
                ariaLabel="Average Confidence Score"
                value={kpis.avgScore / 100}
                appearance={kpis.avgScore >= (radar.framework?.shipThreshold || 80) ? 'success' : 'default'}
              />
            </Stack>
          </Box>
          <Box padding="space.150" backgroundColor="color.background.neutral">
            <Stack space="space.050">
              <Text>Audit Ready (SHIP)</Text>
              <Inline space="space.050" alignBlock="center">
                <Heading size="medium">{kpis.shipCount}</Heading>
                <Lozenge appearance="success">of {kpis.totalIssues}</Lozenge>
              </Inline>
            </Stack>
          </Box>
          <Box padding="space.150" backgroundColor="color.background.neutral">
            <Stack space="space.050">
              <Text>At Risk (Caution / Hold)</Text>
              <Inline space="space.050" alignBlock="center">
                <Heading size="medium">{kpis.atRiskCount}</Heading>
                <Lozenge appearance={kpis.atRiskCount > 0 ? 'moved' : 'success'}>
                  {kpis.atRiskCount > 0 ? 'Action Needed' : 'Clear'}
                </Lozenge>
              </Inline>
            </Stack>
          </Box>
          <Box padding="space.150" backgroundColor="color.background.neutral">
            <Stack space="space.050">
              <Text>Logged Exceptions</Text>
              <Inline space="space.050" alignBlock="center">
                <Heading size="medium">{kpis.exceptionCount}</Heading>
                <Lozenge appearance={kpis.exceptionCount > 0 ? 'moved' : 'default'}>Audit Trail</Lozenge>
              </Inline>
            </Stack>
          </Box>
        </Inline>

        <Box padding="space.150" backgroundColor="color.background.neutral">
          <Stack space="space.100">
            <Heading size="small">Regulatory Framework</Heading>
            <Text>
              Tunes Confluence policy matching, the SHIP threshold, and audit report headers for this project.
              Current: <Strong>{radar.framework.standard}</Strong> (SHIP {radar.framework.shipThreshold}+)
            </Text>
            <Select
              inputId="framework-select"
              isDisabled={savingFramework}
              value={{ label: radar.framework.label, value: radar.framework.id }}
              options={radar.frameworks.map((f) => ({ label: `${f.label} — SHIP ${f.shipThreshold}+`, value: f.id }))}
              onChange={handleFrameworkChange}
            />
            {frameworkMsg && <Text>{frameworkMsg}</Text>}
          </Stack>
        </Box>

        <Stack space="space.100">
          <Inline spread="space-between" alignBlock="center" shouldWrap>
            <Heading size="medium">Tracked Changes ({filteredItems.length})</Heading>
            <Inline space="space.050" shouldWrap>
              <Button appearance={filter === 'ALL' ? 'primary' : 'subtle'} spacing="compact" onClick={() => setFilter('ALL')}>
                All ({radar.items.length})
              </Button>
              <Button appearance={filter === 'AT_RISK' ? 'primary' : 'subtle'} spacing="compact" onClick={() => setFilter('AT_RISK')}>
                At Risk ({kpis.atRiskCount})
              </Button>
              <Button appearance={filter === 'EXCEPTIONS' ? 'primary' : 'subtle'} spacing="compact" onClick={() => setFilter('EXCEPTIONS')}>
                Exceptions ({kpis.exceptionCount})
              </Button>
              <Button appearance={filter === 'PENDING' ? 'primary' : 'subtle'} spacing="compact" onClick={() => setFilter('PENDING')}>
                Pending Sign-Off ({kpis.pendingSignoffCount})
              </Button>
            </Inline>
          </Inline>

          <DynamicTable
            head={head}
            rows={rows}
            emptyView={<Text>No issues match the selected filter.</Text>}
          />
        </Stack>

        <Stack space="space.150">
          <Inline spread="space-between" alignBlock="center" shouldWrap>
            <Heading size="medium">Recent Audit Trail ({radar.auditLog.length})</Heading>
            <Inline space="space.050">
              <Button
                appearance={exportFormat === 'markdown' ? 'primary' : 'default'}
                spacing="compact"
                onClick={() => setExportFormat(exportFormat === 'markdown' ? null : 'markdown')}
              >
                Export Markdown
              </Button>
              <Button
                appearance={exportFormat === 'csv' ? 'primary' : 'default'}
                spacing="compact"
                onClick={() => setExportFormat(exportFormat === 'csv' ? null : 'csv')}
              >
                Export CSV
              </Button>
            </Inline>
          </Inline>

          {exportFormat && (
            <Stack space="space.050">
              <Text>
                Ready-to-share <Strong>{exportFormat.toUpperCase()}</Strong> audit trail for external auditors:
              </Text>
              <TextArea
                name="auditExport"
                value={formatAuditExport(radar, exportFormat)}
                isReadOnly
                minimumRows={7}
              />
            </Stack>
          )}

          {radar.auditLog.length === 0 ? (
            <Text>No formal sign-offs recorded yet. Open any Jira issue to record an audit decision.</Text>
          ) : (
            radar.auditLog.map((entry, i) => (
              <Box key={i} padding="space.100" backgroundColor="color.background.neutral">
                <Inline space="space.100" alignBlock="center">
                  <Lozenge
                    appearance={
                      entry.decision === 'APPROVED'
                        ? 'success'
                        : entry.decision === 'APPROVED_EXCEPTION'
                          ? 'moved'
                          : 'removed'
                    }
                  >
                    {entry.decision === 'APPROVED_EXCEPTION' ? 'EXCEPTION' : entry.decision}
                  </Lozenge>
                  <Text>
                    <Strong>{entry.issueKey}</Strong> — Score {entry.scoreAtDecision}/100 by {entry.actorName}: {entry.rationale}
                  </Text>
                </Inline>
              </Box>
            ))
          )}
        </Stack>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <ProjectRadar />
  </React.StrictMode>
);
