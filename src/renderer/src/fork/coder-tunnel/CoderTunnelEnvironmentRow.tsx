import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useIntlLocale } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ForkCoderTunnelApi } from '../../../../shared/fork/coder-tunnel/coder-tunnel-fork-api'
import { CODER_TUNNEL_DEFAULT_REMOTE_PORT } from '../../../../shared/fork/coder-tunnel/coder-tunnel-settings'
import type {
  CoderTunnelPhase,
  CoderTunnelStatus
} from '../../../../shared/fork/coder-tunnel/coder-tunnel-status'
import { CODER_TUNNEL_HINTS, coderTunnelDotClass } from './coder-tunnel-phase'
import { signInPortsText, useCoderTunnelText } from './coder-tunnel-text'
import { publishCoderTunnelStatus, useCoderTunnel } from './use-coder-tunnel'

// Electron prefixes errors thrown in main with the IPC channel; show only main's own message.
function message(reason: unknown): string {
  const text = reason instanceof Error ? reason.message : String(reason)
  return text.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

/** One saved server: its tunnel state, and the "Open through Coder" editor. */
export function CoderTunnelEnvironmentRow({
  api,
  environmentId,
  name
}: {
  api: ForkCoderTunnelApi
  environmentId: string
  name: string
}): React.JSX.Element {
  const text = useCoderTunnelText()
  const locale = useIntlLocale()
  const { config, state, supervising } = useCoderTunnel(environmentId)
  const [editing, setEditing] = useState(false)
  const [workspace, setWorkspace] = useState('')
  const [remotePort, setRemotePort] = useState(String(CODER_TUNNEL_DEFAULT_REMOTE_PORT))
  const [localPort, setLocalPort] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Keyed on the saved values, so status pushes never wipe a draft being typed.
  const savedWorkspace = config?.workspace ?? ''
  const savedRemote = config?.remotePort ?? CODER_TUNNEL_DEFAULT_REMOTE_PORT
  const savedLocal = config?.localPort ?? null
  useEffect(() => {
    setWorkspace(savedWorkspace)
    setRemotePort(String(savedRemote))
    setLocalPort(savedLocal === null ? '' : String(savedLocal))
  }, [savedWorkspace, savedRemote, savedLocal])

  const run = (action: () => Promise<CoderTunnelStatus>, close = false): void => {
    setBusy(true)
    setError(null)
    void action()
      .then((next) => {
        publishCoderTunnelStatus(next)
        if (close) {
          setEditing(false)
        }
      })
      .catch((reason: unknown) => setError(message(reason)))
      .finally(() => setBusy(false))
  }

  const phase: CoderTunnelPhase = supervising && state ? state.phase : 'stopped'
  const hint = config ? CODER_TUNNEL_HINTS[phase] : undefined
  const signInPorts = supervising ? signInPortsText(text, state?.signInForward) : null

  return (
    <div className="space-y-1.5 px-4 py-2.5 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{name}</span>
        {config ? (
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <span className={cn('size-1.5 shrink-0 rounded-full', coderTunnelDotClass(phase))} />
            <span className="shrink-0 text-foreground">{text(`phase.${phase}`)}</span>
            <span className="min-w-0 truncate">
              {text('forwarding', {
                localPort: config.localPort,
                workspace: config.workspace,
                remotePort: config.remotePort
              })}
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground">{text('notSet')}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {config && supervising ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={busy || phase === 'starting'}
              onClick={() => run(() => api.retry(environmentId))}
            >
              {text('retry')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-expanded={editing}
            onClick={() => setEditing((value) => !value)}
          >
            {config ? text('edit') : text('setUp')}
          </Button>
        </span>
      </div>
      {config ? (
        <div className="space-y-1 text-muted-foreground">
          {hint ? <p>{text(hint, { workspace: config.workspace })}</p> : null}
          {signInPorts ? <p>{text('signInRow', { ports: signInPorts })}</p> : null}
          {!supervising ? <p>{text('notSupervising')}</p> : null}
          {state?.lastError ? (
            <p className="break-words font-mono text-2xs">
              {text('lastError', { error: state.lastError })}
            </p>
          ) : null}
          {state?.retryAt ? (
            <p>{text('retryAt', { time: new Date(state.retryAt).toLocaleTimeString(locale) })}</p>
          ) : null}
        </div>
      ) : null}
      {editing ? (
        <form
          className="flex flex-wrap items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            run(
              () =>
                api.set(environmentId, {
                  workspace: workspace.trim(),
                  remotePort: Number(remotePort),
                  localPort: Number(localPort)
                }),
              true
            )
          }}
        >
          <Input
            value={workspace}
            onChange={(event) => setWorkspace(event.target.value)}
            placeholder={text('workspacePlaceholder')}
            aria-label={text('workspace')}
            density="compact"
            className="w-40"
          />
          <Input
            inputMode="numeric"
            value={remotePort}
            onChange={(event) => setRemotePort(event.target.value)}
            placeholder={text('remotePort')}
            aria-label={text('remotePort')}
            title={text('remotePort')}
            density="compact"
            className="w-20"
          />
          <Input
            inputMode="numeric"
            value={localPort}
            onChange={(event) => setLocalPort(event.target.value)}
            placeholder={text('localPort')}
            aria-label={text('localPort')}
            title={text('localPort')}
            density="compact"
            className="w-20"
          />
          <Button type="submit" variant="outline" size="xs" disabled={busy || !workspace.trim()}>
            {text('save')}
          </Button>
          {config ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={busy}
              onClick={() => run(() => api.clear(environmentId), true)}
            >
              {text('remove')}
            </Button>
          ) : null}
        </form>
      ) : null}
      {error ? <p className="text-destructive">{error}</p> : null}
    </div>
  )
}
