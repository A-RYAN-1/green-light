import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// Colours come only from Atlassian design tokens, so the page follows the Jira light or dark theme.
const card = xcss({
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderRadius: 'border.radius',
  padding: 'space.200',
});

const pickerBox = xcss({ width: '320px' });

const VERDICT = {
  red: { label: 'Not safe to ship', lozenge: 'removed', badge: 'removed' },
  amber: { label: 'Ship with care', lozenge: 'moved', badge: 'warning' },
  green: { label: 'Safe to ship', lozenge: 'success', badge: 'success' },
};

const SEVERITY_LOZENGE = { red: 'removed', amber: 'moved' };

/** Plain-language name for each rule, shown next to its message. */
const RULE_LABEL = {
  'done-pr-not-merged': 'Done, code not merged',
  'done-no-code': 'Done, no code linked',
  'merged-not-done': 'Merged, not Done',
  'not-done': 'Not Done',
  'build-failed': 'Build failed',
  'build-running': 'Build running',
  'not-deployed': 'Not deployed yet',
  'deployment-failed': 'Deployment failed',
  'owner-away': 'Owner away',
  'no-runbook': 'No runbook',
  'empty-release': 'Empty release',
};

/** Unreleased versions first, soonest release date first; then released, newest first. */
function sortVersions(versions) {
  const open = versions.filter((v) => !v.released && !v.archived);
  const done = versions.filter((v) => v.released && !v.archived);
  const byDate = (a, b) => (a.releaseDate ?? '9999').localeCompare(b.releaseDate ?? '9999') || a.name.localeCompare(b.name);
  return [...open.sort(byDate), ...done.sort((a, b) => byDate(b, a))];
}

function versionOption(v) {
  const when = v.releaseDate ? `, due ${v.releaseDate}` : '';
  return { label: `${v.name}${v.released ? ' (released)' : when}`, value: v.id };
}

const Reason = ({ finding }) => (
  <Inline space="space.100" alignBlock="center" shouldWrap>
    <Lozenge appearance={SEVERITY_LOZENGE[finding.severity]}>{RULE_LABEL[finding.rule] ?? finding.rule}</Lozenge>
    <Link href={finding.url} openNewTab>
      {finding.message}
    </Link>
  </Inline>
);

const Summary = ({ data }) => {
  const { result } = data;
  const v = VERDICT[result.verdict];
  const total = result.items.length;
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Inline space="space.200" alignBlock="center" shouldWrap>
          <Lozenge appearance={v.lozenge} isBold>
            {v.label}
          </Lozenge>
          <Heading as="h2">Score {result.score}</Heading>
          <Text>
            {result.counts.green} of {total} work items have no findings
          </Text>
        </Inline>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Badge appearance="removed">{result.counts.red}</Badge>
          <Text>red</Text>
          <Badge appearance="warning">{result.counts.amber}</Badge>
          <Text>amber</Text>
          <Badge appearance="success">{result.counts.green}</Badge>
          <Text>green</Text>
          <Text>
            {' '}
            · {data.releaseDate ? `Release date ${data.releaseDate}` : 'No release date set'} ·{' '}
            <Link href={data.releaseUrl} openNewTab>
              Open {result.name} in Jira
            </Link>
          </Text>
        </Inline>
        <Text size="small" color="color.text.subtlest">
          The score is the share of work items with no findings. The verdict is the worst finding, so one red item makes the
          release red whatever the score.
        </Text>
      </Stack>
    </Box>
  );
};

const ReleaseFindings = ({ findings }) =>
  findings.length === 0 ? null : (
    <SectionMessage appearance={findings.some((f) => f.severity === 'red') ? 'error' : 'warning'} title="Release-level findings">
      <Stack space="space.100">
        {findings.map((f) => (
          <Reason key={`${f.rule}-${f.message}`} finding={f} />
        ))}
      </Stack>
    </SectionMessage>
  );

const head = {
  cells: [
    { key: 'item', content: 'Work item', width: 30 },
    { key: 'verdict', content: 'Verdict', width: 12 },
    { key: 'reasons', content: 'Reasons', width: 58 },
  ],
};

const ItemsTable = ({ items }) => {
  const rows = items.map((item) => ({
    key: item.key,
    cells: [
      {
        key: 'item',
        content: (
          <Stack space="space.050">
            <Link href={item.url} openNewTab>
              {item.key}
            </Link>
            <Text>{item.summary}</Text>
          </Stack>
        ),
      },
      {
        key: 'verdict',
        content: <Lozenge appearance={VERDICT[item.verdict].lozenge}>{item.verdict}</Lozenge>,
      },
      {
        key: 'reasons',
        content:
          item.findings.length === 0 ? (
            <Text color="color.text.subtle">No findings: Done, and its code, builds and deployments meet the release policy</Text>
          ) : (
            <Stack space="space.075">
              {item.findings.map((f) => (
                <Reason key={`${f.rule}-${f.url}`} finding={f} />
              ))}
            </Stack>
          ),
      },
    ],
  }));
  return <DynamicTable caption="Work items, red first" head={head} rows={rows} rowsPerPage={25} />;
};

// Where the pull requests, builds and deployments came from.
const ORIGIN_LABEL = { 'teamwork-graph': 'Teamwork Graph', 'dev-summary': "Jira's Development summary" };
const EvidenceNote = ({ origins }) => {
  const labels = origins.map((o) => ORIGIN_LABEL[o]).filter(Boolean);
  return labels.length ? (
    <Text size="small" color="color.text.subtlest">
      Evidence: Jira work items and {labels.join(' and ')}
    </Text>
  ) : null;
};

const TREND_TEXT = { up: 'Score is rising', down: 'Score is falling', flat: 'Score is steady' };
const ruleName = (r) => RULE_LABEL[r] ?? r;

function changeLine(c) {
  const rules = (list) => list.map(ruleName).join(', ');
  if (c.kind === 'added') return `joined the release as ${c.to}${c.appeared.length ? ` (${rules(c.appeared)})` : ''}`;
  if (c.kind === 'removed') return 'left the release';
  const move = c.from !== c.to ? `${c.from} to ${c.to}` : `still ${c.to}`;
  const bits = [];
  if (c.appeared.length) bits.push(`new: ${rules(c.appeared)}`);
  if (c.cleared.length) bits.push(`cleared: ${rules(c.cleared)}`);
  return `${move}${bits.length ? ` (${bits.join('; ')})` : ''}`;
}

const OUTLOOK = {
  ready: { label: 'Ready', appearance: 'success' },
  'on-track': { label: 'On track', appearance: 'success' },
  'at-risk': { label: 'At risk', appearance: 'inprogress' },
  'will-miss': { label: 'Will miss the date', appearance: 'removed' },
  overdue: { label: 'Overdue', appearance: 'removed' },
  'no-history': { label: 'Not enough checks yet', appearance: 'default' },
};

const Forecast = ({ forecast }) => {
  if (!forecast) return null;
  const o = OUTLOOK[forecast.outlook] ?? OUTLOOK['no-history'];
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Inline space="space.150" alignBlock="center" shouldWrap>
          <Heading as="h3">Forecast</Heading>
          <Lozenge appearance={o.appearance} isBold>{o.label}</Lozenge>
          {forecast.daysLeft !== null ? (
            <Text size="small" color="color.text.subtlest">
              {forecast.daysLeft >= 0 ? `${forecast.daysLeft} days to the release date` : `${-forecast.daysLeft} days past the release date`}
            </Text>
          ) : null}
        </Inline>
        <Text>{forecast.reason}</Text>
        {forecast.open.length > 0 ? (
          <Stack space="space.075">
            {forecast.open.map((i) => (
              <Inline key={i.key} space="space.100" alignBlock="center" shouldWrap>
                <Lozenge appearance={i.verdict === 'red' ? 'removed' : 'inprogress'}>{i.key}</Lozenge>
                <Text size="small" color="color.text.subtle">
                  open since {new Date(i.openSince).toLocaleDateString()}
                  {i.rules.length ? `: ${i.rules.map(ruleName).join(', ')}` : ''}
                </Text>
              </Inline>
            ))}
          </Stack>
        ) : null}
        {forecast.flippers.length > 0 ? (
          <Text size="small" color="color.text.subtle">
            Keeps flipping: {forecast.flippers.map((f) => `${f.key} (${f.flips} changes)`).join(', ')}
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
};

const History = ({ history, change, trend }) => {
  if (!history || history.length === 0) return null;
  const shown = [...history].reverse().slice(0, 8);
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Inline space="space.150" alignBlock="center" shouldWrap>
          <Heading as="h3">History</Heading>
          <Lozenge appearance={trend === 'down' ? 'removed' : trend === 'up' ? 'success' : 'default'}>{TREND_TEXT[trend]}</Lozenge>
          <Text size="small" color="color.text.subtlest">
            {history.length} {history.length === 1 ? 'check' : 'checks'} kept
          </Text>
        </Inline>
        {change ? (
          <Stack space="space.075">
            <Text>
              Since {new Date(change.since).toLocaleString()}: score {change.scoreDelta > 0 ? '+' : ''}
              {change.scoreDelta}
              {change.verdictFrom !== change.verdictTo ? `, verdict ${change.verdictFrom} to ${change.verdictTo}` : ''}
            </Text>
            {change.items.length === 0 ? (
              <Text color="color.text.subtle">No work item changed.</Text>
            ) : (
              change.items.map((c) => (
                <Inline key={c.key} space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance={c.kind === 'worse' ? 'removed' : c.kind === 'better' ? 'success' : 'default'}>{c.key}</Lozenge>
                  <Text>{changeLine(c)}</Text>
                </Inline>
              ))
            )}
          </Stack>
        ) : (
          <Text color="color.text.subtle">First check of this release. The next one will show what changed.</Text>
        )}
        <Stack space="space.050">
          {shown.map((h) => (
            <Text key={h.checkedAt} size="small" color="color.text.subtle">
              {new Date(h.checkedAt).toLocaleString()} · {VERDICT[h.verdict].label} · score {h.score}
            </Text>
          ))}
        </Stack>
      </Stack>
    </Box>
  );
};

const App = () => {
  const [versions, setVersions] = useState(null);
  const [selected, setSelected] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('listVersions')
      .then((res) => {
        const sorted = sortVersions(res.versions);
        setVersions(sorted);
        if (sorted[0]) setSelected(versionOption(sorted[0]));
      })
      .catch((e) => setError({ error: `Could not list versions: ${e?.message ?? e}` }));
  }, []);

  const check = useCallback((option) => {
    if (!option) return;
    setLoading(true);
    setError(null);
    invoke('getReleaseResult', { versionId: option.value })
      .then((res) => {
        if (res.ok) setData(res);
        else {
          setData(null);
          setError(res);
        }
      })
      .catch((e) => {
        setData(null);
        setError({ error: `Could not check the release: ${e?.message ?? e}` });
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => check(selected), [selected, check]);

  const options = useMemo(() => (versions ?? []).map(versionOption), [versions]);

  if (versions && versions.length === 0) {
    return (
      <EmptyState
        header="No releases in this project yet"
        description="Create a version in Releases and add work items to it; Green Light then checks it against merged code, builds, deployments and the runbook."
      />
    );
  }

  return (
    <Stack space="space.250">
      <Stack space="space.050">
        <Heading as="h1">Is this release safe to ship?</Heading>
        <Text color="color.text.subtle">
          Every work item in the release, checked against its pull requests, builds, deployments and linked runbook. Each
          reason links to its evidence.
        </Text>
      </Stack>
      <Inline space="space.150" alignBlock="end" shouldWrap>
        <Box xcss={pickerBox}>
          <Label labelFor="release">Release</Label>
          <Select
            inputId="release"
            placeholder="Choose a release"
            isLoading={versions === null}
            options={options}
            value={selected}
            onChange={setSelected}
          />
        </Box>
        <Button onClick={() => check(selected)} isDisabled={!selected || loading}>
          Check again
        </Button>
        {data && !loading ? (
          <Text size="small" color="color.text.subtlest">
            Checked {new Date(data.checkedAt).toLocaleString()}
          </Text>
        ) : null}
      </Inline>
      {error ? (
        <SectionMessage appearance="error" title="No verdict for this release">
          <Text>{error.error}</Text>
          <Text>Green Light does not guess: fix the access or data problem above and check again.</Text>
        </SectionMessage>
      ) : null}
      {loading ? (
        <Inline space="space.100" alignBlock="center">
          <Spinner label="Checking the release" />
          <Text>Reading work items, code, builds and deployments</Text>
        </Inline>
      ) : null}
      {data && !loading ? (
        <Stack space="space.250">
          <Summary data={data} />
          <EvidenceNote origins={data.result.evidenceOrigins ?? []} />
          <ReleaseFindings findings={data.result.releaseFindings} />
          <Forecast forecast={data.forecast} />
          <History history={data.history} change={data.change} trend={data.trend} />
          <ItemsTable items={data.result.items} />
        </Stack>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
