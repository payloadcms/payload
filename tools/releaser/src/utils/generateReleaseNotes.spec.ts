import type { GitCommit } from 'changelogen'

import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./getLatestCommits.js', () => ({ getLatestCommits: vi.fn(async () => []) }))
vi.mock('./getRecommendedBump.js', () => ({ getRecommendedBump: vi.fn(async () => 'patch') }))

import { generateReleaseNotes } from './generateReleaseNotes.js'
import { getLatestCommits } from './getLatestCommits.js'

const featureCommit: GitCommit = {
  author: { email: 'dev@example.com', name: 'Dev' },
  authors: [{ email: 'dev@example.com', name: 'Dev' }],
  body: '',
  description: 'add a new field',
  isBreaking: false,
  message: 'feat: add a new field',
  references: [{ type: 'hash', value: '1234567890abcdef' }],
  scope: '',
  shortHash: '1234567',
  type: 'feat',
}

const releaseBumpCommit: GitCommit = {
  author: { email: 'bot@example.com', name: 'github-actions[bot]' },
  authors: [{ email: 'bot@example.com', name: 'github-actions[bot]' }],
  body: '',
  description: 'v4.0.0-canary.10',
  isBreaking: false,
  message: 'chore(release): v4.0.0-canary.10',
  references: [{ type: 'hash', value: 'abcdef1234567890' }],
  scope: 'release',
  shortHash: 'abcdef1',
  type: 'chore',
}

/** Answers every per-commit author lookup with one GitHub user */
function stubGitHub() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ author: { email: 'dev@example.com', login: 'dev' } }),
    })),
  )
}

describe('generateReleaseNotes', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('should return a prefilled releases/new URL for the version', async () => {
    vi.stubGlobal('fetch', vi.fn())

    const { releaseTag, releaseUrl } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-canary.5',
      toVersion: 'HEAD',
    })

    expect(releaseTag).toBe('v4.0.0-canary.6')
    expect(releaseUrl).toContain('github.com/payloadcms/payload/releases/new')
    // A canary (non-'latest') version is flagged as a prerelease in the URL.
    expect(releaseUrl).toContain('prerelease=1')
  })

  it('should calculate the release tag when toVersion is not a valid tag', async () => {
    const { releaseTag } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-canary.5',
      toVersion: 'v4-preview-branch',
    })

    expect(getLatestCommits).toHaveBeenCalledWith('v4.0.0-canary.5', 'v4-preview-branch')
    expect(releaseTag).toBe('v4.0.0-canary.6')
  })

  it('should include changes between the previous and new tag without the bump commit', async () => {
    vi.mocked(getLatestCommits).mockResolvedValueOnce([releaseBumpCommit, featureCommit])
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ author: { email: 'dev@example.com', login: 'dev' } }),
      })),
    )

    const { changelog, releaseNotes, releaseTag, releaseUrl } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-canary.8',
      toVersion: 'v4.0.0-canary.10',
    })

    expect(getLatestCommits).toHaveBeenCalledWith('v4.0.0-canary.8', 'v4.0.0-canary.10')
    expect(releaseTag).toBe('v4.0.0-canary.10')
    expect(changelog).toContain(
      'github.com/payloadcms/payload/compare/v4.0.0-canary.8...v4.0.0-canary.10',
    )
    expect(releaseNotes).toContain('add a new field')
    expect(releaseNotes).not.toContain('**release:** v4.0.0-canary.10')
    expect(releaseUrl).toContain('tag=v4.0.0-canary.10')
  })

  it('should write notes without sections for a tagged release with no changes', async () => {
    const { releaseNotes, releaseTag } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-canary.9',
      toVersion: 'v4.0.0-canary.10',
    })

    expect(releaseTag).toBe('v4.0.0-canary.10')
    expect(releaseNotes).not.toContain('###')
  })

  it('should write notes without sections for a tagged release with only its bump commit', async () => {
    vi.mocked(getLatestCommits).mockResolvedValueOnce([releaseBumpCommit])

    const { releaseNotes } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-canary.9',
      toVersion: 'v4.0.0-canary.10',
    })

    expect(releaseNotes).not.toContain('###')
    expect(releaseNotes).not.toContain('**release:** v4.0.0-canary.10')
  })

  it('should write notes without sections for a tagged release with only current and unpublished prior bump commits', async () => {
    vi.mocked(getLatestCommits).mockResolvedValueOnce([
      releaseBumpCommit,
      {
        ...releaseBumpCommit,
        description: 'v4.0.0-canary.8',
        message: 'chore(release): v4.0.0-canary.8',
      },
    ])

    const { releaseNotes } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-canary.7',
      toVersion: 'v4.0.0-canary.10',
    })

    expect(releaseNotes).not.toContain('###')
    expect(releaseNotes).not.toContain('v4.0.0-canary.8')
  })

  it('should label notes with releaseTag for a HEAD range', async () => {
    vi.stubGlobal('fetch', vi.fn())

    const { changelog, releaseTag, releaseUrl } = await generateReleaseNotes({
      fromVersion: 'v3.91.0',
      releaseTag: 'v3.92.0',
      toVersion: 'HEAD',
    })

    expect(releaseTag).toBe('v3.92.0')
    expect(changelog).toContain('compare/v3.91.0...v3.92.0')
    expect(releaseUrl).toContain('tag=v3.92.0')
    expect(releaseUrl).not.toContain('prerelease=1')
  })

  it.each([
    'Written with AI',
    'Written with AI.',
    '🤖 Written with AI',
    '_Written with AI_',
    '> Drafted with AI',
    'Written by AI',
    'Redacted with AI',
    'Written with AI (Claude Code).',
    'Generated with Claude Code',
    '> Written by AI (Claude Code). The measurements were also run by AI.',
    '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
  ])('should drop a trailing "%s" line from breaking change notes', async (attribution) => {
    vi.mocked(getLatestCommits).mockResolvedValueOnce([
      {
        ...featureCommit,
        body: [
          'Some context.',
          '',
          '## Breaking Changes',
          '',
          'Rename the `foo` option to `bar`.',
          '',
          attribution,
          '',
          '---------',
          '',
          'Co-authored-by: Dev <dev@example.com>',
        ].join('\n'),
        isBreaking: true,
      },
    ])
    stubGitHub()

    const { releaseNotes } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-beta.1',
      toVersion: 'v4.0.0-beta.2',
    })

    expect(releaseNotes).toContain('Rename the `foo` option to `bar`.')
    expect(releaseNotes).not.toContain(attribution)
  })

  it.each([
    'Generated with AI SDK v4, existing clients must be regenerated before upgrading.',
    'Generated with AI, existing clients must be regenerated before upgrading.',
    'Generated with Claude SDK v4? Regenerate your clients before upgrading.',
    'Written with AI (Claude Code). Regenerate your clients before upgrading.',
    'Generated with AI. Existing clients must be regenerated.',
  ])('should keep migration instructions: %s', async (instruction) => {
    vi.mocked(getLatestCommits).mockResolvedValueOnce([
      {
        ...featureCommit,
        body: [
          '## Breaking Changes',
          '',
          'Rename the `foo` option to `bar`.',
          '',
          instruction,
        ].join('\n'),
        isBreaking: true,
      },
    ])
    stubGitHub()

    const { releaseNotes } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-beta.1',
      toVersion: 'v4.0.0-beta.2',
    })

    expect(releaseNotes).toContain(instruction)
  })

  it('should drop a trailing Claude Code session link and the attribution above it', async () => {
    vi.mocked(getLatestCommits).mockResolvedValueOnce([
      {
        ...featureCommit,
        body: [
          '## Breaking Changes',
          '',
          'Rename the `foo` option to `bar`.',
          '',
          'Written with AI.',
          '',
          'https://claude.ai/code/session_01FrjEafVqvNLJv9S5yQXMpu',
        ].join('\n'),
        isBreaking: true,
      },
    ])
    stubGitHub()

    const { releaseNotes } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-beta.1',
      toVersion: 'v4.0.0-beta.2',
    })

    expect(releaseNotes).toContain('Rename the `foo` option to `bar`.')
    expect(releaseNotes).not.toContain('Written with AI')
    expect(releaseNotes).not.toContain('claude.ai/code')
  })

  it('should drop an AI attribution line from first-paragraph breaking change notes', async () => {
    vi.mocked(getLatestCommits).mockResolvedValueOnce([
      {
        ...featureCommit,
        body: 'Rename the `foo` option to `bar`.\nWritten with AI',
        isBreaking: true,
      },
    ])
    stubGitHub()

    const { releaseNotes } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-beta.1',
      toVersion: 'v4.0.0-beta.2',
    })

    expect(releaseNotes).toContain('Rename the `foo` option to `bar`.')
    expect(releaseNotes).not.toContain('Written with AI')
  })

  it('should drop release bump commits from a HEAD range', async () => {
    vi.mocked(getLatestCommits).mockResolvedValueOnce([releaseBumpCommit, featureCommit])
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ author: { email: 'dev@example.com', login: 'dev' } }),
      })),
    )

    const { changelog } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-canary.9',
      releaseTag: 'v4.0.0-canary.11',
      toVersion: 'HEAD',
    })

    expect(changelog).toContain('add a new field')
    expect(changelog).not.toContain('v4.0.0-canary.10')
  })
})
