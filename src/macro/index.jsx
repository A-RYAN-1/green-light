import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Inline, Label, Link, Lozenge, Spinner, Stack, Text, Textfield, useConfig, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';

// GL-9: the release status card for a Confluence page. Colours come from design tokens only.
const card = xcss({
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderRadius: 'border.radius',
  padding: 'space.200',
});

const VERDICT = {
  red: { label: 'Not safe to ship', lozenge: 'removed' },
  amber: { label: 'Ship with care', lozenge: 'moved' },
  green: { label: 'Safe to ship', lozenge: 'success' },
};

const Config = () => (
  <>
    <Label labelFor="projectKey">Jira project key</Label>
    <Textfield id="projectKey" name="projectKey" placeholder="MOBL" />
    <Label labelFor="version">Release name (empty: next unreleased)</Label>
    <Textfield id="version" name="version" placeholder="e.g. Mobile 2.4.0" />
  </>
);

const App = () => {
  const config = useConfig();
  const [state, setState] = useState({ loading: false });
  const projectKey = config?.projectKey?.trim();
  const version = config?.version?.trim();

  useEffect(() => {
    // useConfig is undefined until the macro has been configured, so that means "not configured yet".
    if (!projectKey) {
      setState({ loading: false });
      return;
    }
    setState({ loading: true });
    invoke('getMacroStatus', { projectKey, version })
      .then((r) => setState({ loading: false, ...r }))
      .catch((e) => setState({ loading: false, ok: false, error: e?.message ?? 'Could not load the release' }));
  }, [config, projectKey, version]);

  if (state.loading) return <Spinner label="Checking the release" />;
  if (!projectKey) return <Text>Edit this macro and enter a Jira project key to show its release status.</Text>;
  if (!state.ok) return <Text>Green Light could not check {projectKey}: {state.error}</Text>;

  const v = VERDICT[state.verdict];
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Inline space="space.150" alignBlock="center">
          <Lozenge appearance={v.lozenge} isBold>{v.label}</Lozenge>
          <Text weight="bold">{state.name}</Text>
          <Text>Score {state.score}</Text>
        </Inline>
        <Text>
          {state.counts.red} red, {state.counts.amber} amber, {state.counts.green} green of {state.total} work items
          {state.releaseDate ? `, release date ${state.releaseDate}` : ''}.
        </Text>
        {state.blockers.map((b) => (
          <Stack key={b.key} space="space.050">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance={b.verdict === 'red' ? 'removed' : 'moved'}>{b.verdict}</Lozenge>
              <Link href={b.url}>{b.key}</Link>
              <Text>{b.summary}</Text>
            </Inline>
            <Link href={b.reasons[0].url}>{b.reasons[0].message}</Link>
          </Stack>
        ))}
        {state.more > 0 ? <Text>and {state.more} more in Green Light.</Text> : null}
        {state.verdict === 'green' ? <Text>No blockers found.</Text> : null}
        <Text size="small" color="color.text.subtlest">{state.note}</Text>
      </Stack>
    </Box>
  );
};

ForgeReconciler.addConfig(<Config />);
ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
