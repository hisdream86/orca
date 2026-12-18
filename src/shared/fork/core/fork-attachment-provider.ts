/** Reference providers this fork adds; joined onto WorkspaceAttachment['provider'] at one seam. */
export type ForkAttachmentProvider = 'slack'

export function isForkAttachmentProvider(value: unknown): value is ForkAttachmentProvider {
  return value === 'slack'
}

/** Display names for fork providers, for label maps keyed by every attachment provider. */
export const FORK_ATTACHMENT_PROVIDER_LABELS: Record<ForkAttachmentProvider, string> = {
  slack: 'Slack'
}
