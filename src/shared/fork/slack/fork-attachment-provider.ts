/** Reference providers this fork adds; joined onto WorkspaceAttachment['provider'] at one seam. */
export type ForkAttachmentProvider = 'slack'

export function isForkAttachmentProvider(value: unknown): value is ForkAttachmentProvider {
  return value === 'slack'
}
