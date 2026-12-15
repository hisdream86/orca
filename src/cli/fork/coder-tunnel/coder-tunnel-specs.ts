import type { CommandSpec } from '../../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../../arguments/args'

const LOCAL_NOTE =
  "Reads and writes this computer's Orcastra profile; the desktop app picks the change up while it runs. Headless `orca serve` never opens Coder tunnels."

export const FORK_CODER_TUNNEL_SPECS: CommandSpec[] = [
  {
    path: ['coder-tunnel', 'status'],
    summary: 'Show which saved servers open through Coder, and each tunnel state',
    usage: 'orca coder-tunnel status [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    notes: [LOCAL_NOTE]
  },
  {
    path: ['coder-tunnel', 'set'],
    summary: 'Open a saved server through `coder port-forward` while the desktop app runs',
    usage:
      'orca coder-tunnel set <server> --workspace <coder-workspace> --local-port <port> [--remote-port <port>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'server', 'workspace', 'local-port', 'remote-port'],
    positionalArgs: ['server'],
    notes: [
      LOCAL_NOTE,
      '<server> is a saved environment id or name, as in `orca environment list`. Its address should be ws://127.0.0.1:<local-port>.',
      'Runs `coder port-forward <workspace> --tcp <local-port>:<remote-port> --disable-autostart`: a stopped workspace is reported, never started. An existing listener on the local port is reused.'
    ],
    examples: ['orca coder-tunnel set coder-pod --workspace kevin-orca --local-port 16768']
  },
  {
    path: ['coder-tunnel', 'clear'],
    summary: 'Stop opening a saved server through Coder',
    usage: 'orca coder-tunnel clear <server> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'server'],
    positionalArgs: ['server'],
    notes: [LOCAL_NOTE]
  }
]

const FLAG_HELP: Record<string, string> = {
  server: '--server <server>      Saved environment id or name',
  workspace: '--workspace <name>     Coder workspace (name or owner/name)',
  'local-port': '--local-port <port>    Port on 127.0.0.1 the server is reached at',
  'remote-port': '--remote-port <port>   Orca server port in the workspace (default 6768)'
}

export function forkCoderTunnelFlagHelp(command: string, flag: string): string | undefined {
  return command.startsWith('coder-tunnel ') ? FLAG_HELP[flag] : undefined
}
