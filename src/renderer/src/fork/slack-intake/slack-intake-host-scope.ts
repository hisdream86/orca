import { createContext, useContext } from 'react'
import type { SettingsHostScope } from '@/components/settings/host-scope/settings-host-scope'

const SlackIntakeHostScopeContext = createContext<SettingsHostScope | null>(null)

/** The host picked in Settings, handed to the Slack intake group from the Automations section seam. */
export const SlackIntakeHostScopeProvider = SlackIntakeHostScopeContext.Provider

/** Null outside Settings: the group then renders nothing rather than guess this computer. */
export function useSlackIntakeHostScope(): SettingsHostScope | null {
  return useContext(SlackIntakeHostScopeContext)
}
