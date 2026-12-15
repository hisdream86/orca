import { describe, expect, it } from 'vitest'
import { toUpstreamOrcaUrl } from './branding'

describe('toUpstreamOrcaUrl', () => {
  it('rewrites only the orcastra scheme', () => {
    expect(toUpstreamOrcaUrl('orcastra://plugins/a.b?catalog=official')).toBe(
      'orca://plugins/a.b?catalog=official'
    )
    expect(toUpstreamOrcaUrl('ORCASTRA://bot/x')).toBe('orca://bot/x')
    expect(toUpstreamOrcaUrl('orca://bot/x')).toBe('orca://bot/x')
    expect(toUpstreamOrcaUrl('orcastrax://bot/x')).toBe('orcastrax://bot/x')
    expect(toUpstreamOrcaUrl('/tmp/orcastra:notes.md')).toBe('/tmp/orcastra:notes.md')
  })
})
