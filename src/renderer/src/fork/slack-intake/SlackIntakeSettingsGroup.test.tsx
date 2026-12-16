// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SettingsHostScope } from '@/components/settings/host-scope/settings-host-scope'
import { useAppStore } from '@/store/index'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { DEFAULT_SLACK_INTAKE_SETTINGS } from '../../../../shared/fork/slack-intake/slack-intake-settings'
import { EMPTY_SLACK_INTAKE_STATE } from '../../../../shared/fork/slack-intake/slack-intake-state'
import type { SlackIntakeStatus } from '../../../../shared/fork/slack-intake/slack-intake-status'
import { SlackIntakeHostScopeProvider } from './slack-intake-host-scope'
import { SlackIntakeSettingsGroup } from './SlackIntakeSettingsGroup'

const callRuntimeRpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc }))

const POD: SettingsHostScope = {
  target: { kind: 'environment', environmentId: 'coder-pod' },
  available: true
}

const status: SlackIntakeStatus = {
  settings: { ...DEFAULT_SLACK_INTAKE_SETTINGS, enabled: false },
  token: { saved: false, sealing: 'host-key', sealingNote: null },
  poller: 'running',
  state: { ...EMPTY_SLACK_INTAKE_STATE, archive: undefined, recent: [] }
}

function renderGroup(scope: SettingsHostScope | null) {
  const group = <SlackIntakeSettingsGroup />
  return render(
    scope ? (
      <SlackIntakeHostScopeProvider value={scope}>{group}</SlackIntakeHostScopeProvider>
    ) : (
      group
    )
  )
}

afterEach(() => {
  cleanup()
  useAppStore.setState({ runtimeEnvironments: [] })
  callRuntimeRpc.mockReset()
})

it('reads and writes Slack intake on the host picked in Settings, never this computer', async () => {
  callRuntimeRpc.mockImplementation(
    async (_target: unknown, method: string, params?: Record<string, unknown>) =>
      method === 'forkSlackIntake.configure'
        ? { ...status, settings: { ...status.settings, ...params } }
        : status
  )
  useAppStore.setState({
    runtimeEnvironments: [publicRuntimeEnvironment({ id: 'coder-pod', name: 'coder-pod' })]
  })
  renderGroup(POD)
  const toggle = await screen.findByRole('switch', { name: 'Watch Slack' })
  fireEvent.click(toggle)
  fireEvent.change(screen.getByLabelText('Slack user token'), {
    target: { value: 'xoxp-secret' }
  })
  fireEvent.submit(screen.getByLabelText('Slack user token').closest('form')!)

  const writes = () =>
    callRuntimeRpc.mock.calls
      .filter(([, method]) => method !== 'forkSlackIntake.status')
      .map(([, method, params]) => [method, params])
  await waitFor(() =>
    expect(writes()).toEqual([
      ['forkSlackIntake.configure', { enabled: true }],
      ['forkSlackIntake.setToken', { token: 'xoxp-secret' }]
    ])
  )
  expect(callRuntimeRpc.mock.calls.every(([target]) => target === POD.target)).toBe(true)
  expect(screen.getByText('On coder-pod')).toBeTruthy()
})

it('shows no controls for a host whose runtime has no Slack intake', async () => {
  callRuntimeRpc.mockRejectedValue(
    new RuntimeRpcCallError({
      id: 'x',
      ok: false,
      error: { code: 'method_not_found', message: 'Unknown method: forkSlackIntake.status' },
      _meta: { runtimeId: 'pod' }
    })
  )
  renderGroup(POD)
  expect(await screen.findByText(/has no Slack intake/)).toBeTruthy()
  expect(screen.queryByRole('switch')).toBeNull()
})

it('renders nothing outside Settings, so it never falls back to this computer', () => {
  renderGroup(null)
  expect(callRuntimeRpc).not.toHaveBeenCalled()
  expect(screen.queryByText('Slack intake')).toBeNull()
})
