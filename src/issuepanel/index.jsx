import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Inline, Link, Lozenge, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

// GL-12: the ship verdict of this work item inside its release, with a fix for every reason.
const VERDICT = {
  red: { label: 'Blocks the release', lozenge: 'removed' },
  amber: { label: 'Ship with care', lozenge: 'moved' },
  green: { label: 'Ready to ship', lozenge: 'success' },
};

const App = () => {
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    invoke('getIssueStatus')
      .then((r) => setState({ loading: false, ...r }))
      .catch((e) => setState({ loading: false, ok: false, error: e?.message ?? 'Could not load the release' }));
  }, []);

  if (state.loading) return <Spinner label="Checking the release" />;
  if (!state.ok) return <Text>Green Light could not check this work item: {state.error}</Text>;
  if (!state.release) return <Text>Add a fix version to see whether this work item is safe to ship.</Text>;
  if (state.notInRelease) return <Text>This work item is not part of {state.release} yet.</Text>;

  const { status } = state;
  const v = VERDICT[status.verdict];
  return (
    <Stack space="space.150">
      <Inline space="space.150" alignBlock="center">
        <Lozenge appearance={v.lozenge} isBold>{v.label}</Lozenge>
        <Link href={state.releaseUrl}>{status.versionName}</Link>
        <Text>release score {status.score}</Text>
      </Inline>
      {status.reasons.length === 0 ? <Text>Pull request merged, build passed and deployed. Nothing is missing.</Text> : null}
      {status.reasons.map((r, i) => (
        <Stack key={`${r.rule}-${i}`} space="space.050">
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance={r.severity === 'red' ? 'removed' : 'moved'}>{r.severity}</Lozenge>
            <Link href={r.url}>{r.message}</Link>
          </Inline>
          <Text size="small" color="color.text.subtle">To fix: {r.fix}</Text>
        </Stack>
      ))}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
