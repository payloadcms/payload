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

type GitActor = { email: null | string; name: null | string; user: { login: string } | null }

const GRAPHQL_URL = 'https://api.github.com/graphql'
const COMMIT_ALIAS_PATTERN = /c(\d+): object\(expression: "(\w+)"\)/g

function makeCommit({ authorName, shortHash }: { authorName: string; shortHash: string }) {
  return {
    ...featureCommit,
    author: { email: `${authorName}@example.com`, name: authorName },
    authors: [{ email: `${authorName}@example.com`, name: authorName }],
    references: [{ type: 'hash' as const, value: shortHash }],
    shortHash,
  }
}

function actor({ email, login, name }: { email?: string; login?: string; name: string }): GitActor {
  return {
    email: email ?? `${name.toLowerCase()}@example.com`,
    name,
    user: login ? { login } : null,
  }
}

/**
 * Emulates the GitHub API: GraphQL `Commit.authors` per aliased commit, and `GET /user/{id}`.
 */
function stubGitHub({
  authorsByHash = {},
  graphqlErrors,
  truncatedHashes = [],
  usersById = {},
}: {
  authorsByHash?: Record<string, GitActor[]>
  graphqlErrors?: { message: string }[]
  /** Commits that report more authors than the query fetched */
  truncatedHashes?: string[]
  usersById?: Record<string, { login: string; type: string }>
}) {
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)

    if (url === GRAPHQL_URL) {
      if (graphqlErrors) {
        return Response.json({ errors: graphqlErrors })
      }
      const { query } = JSON.parse(String(init?.body))
      const repository = Object.fromEntries(
        Array.from(String(query).matchAll(COMMIT_ALIAS_PATTERN), ([, index, hash]) => [
          `c${index}`,
          {
            authors: {
              nodes: authorsByHash[hash] ?? [],
              pageInfo: { hasNextPage: truncatedHashes.includes(hash) },
            },
          },
        ]),
      )
      return Response.json({ data: { repository } })
    }

    const userId = url.match(/^https:\/\/api\.github\.com\/user\/(\d+)$/)?.[1]
    const user = userId ? usersById[userId] : undefined
    if (user) {
      return Response.json(user)
    }

    return Response.json({ message: 'Not Found' }, { status: 404 })
  })

  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function getContributorLines(commits: GitCommit[]): Promise<string[]> {
  vi.mocked(getLatestCommits).mockResolvedValueOnce(commits)
  const { releaseNotes } = await generateReleaseNotes({
    fromVersion: 'v4.0.0-beta.1',
    toVersion: 'v4.0.0-beta.2',
  })
  return releaseNotes.split('\n').filter((line) => line.startsWith('- '))
}

describe('generateReleaseNotes contributors', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('should credit a co-author whose private email GitHub links to an account', async () => {
    stubGitHub({
      authorsByHash: {
        aaaaaaa: [
          actor({ login: 'author', name: 'Author' }),
          actor({ email: 'private@company.com', login: 'coauthor', name: 'Co Author' }),
        ],
      },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'Author', shortHash: 'aaaaaaa' }),
    ])

    expect(lines).toEqual(['- Author (@author)', '- Co Author (@coauthor)'])
  })

  it('should resolve an unlinked ID noreply email by account ID', async () => {
    stubGitHub({
      authorsByHash: {
        aaaaaaa: [actor({ email: '123+oldname@users.noreply.github.com', name: 'Renamed' })],
      },
      usersById: { '123': { login: 'newname', type: 'User' } },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'Renamed', shortHash: 'aaaaaaa' }),
    ])

    expect(lines).toEqual(['- Renamed (@newname)'])
  })

  it('should skip an ID noreply email whose account is not a user', async () => {
    stubGitHub({
      authorsByHash: {
        aaaaaaa: [actor({ email: '456+some-org@users.noreply.github.com', name: 'Org' })],
      },
      usersById: { '456': { login: 'some-org', type: 'Organization' } },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'Org', shortHash: 'aaaaaaa' }),
    ])

    expect(lines).toEqual([])
  })

  it('should use the login of an unlinked noreply email without ID', async () => {
    stubGitHub({
      authorsByHash: {
        aaaaaaa: [actor({ email: 'oldtimer@users.noreply.github.com', name: 'Old Timer' })],
      },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'Old Timer', shortHash: 'aaaaaaa' }),
    ])

    expect(lines).toEqual(['- Old Timer (@oldtimer)'])
  })

  it('should skip an email linked to no account', async () => {
    stubGitHub({
      authorsByHash: { aaaaaaa: [actor({ email: 'dev@laptop.local', name: 'Unknown' })] },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'Unknown', shortHash: 'aaaaaaa' }),
    ])

    expect(lines).toEqual([])
  })

  it('should exclude bots and AI agents', async () => {
    stubGitHub({
      authorsByHash: {
        aaaaaaa: [
          actor({ login: 'author', name: 'Author' }),
          actor({
            email: '223556219+Copilot@users.noreply.github.com',
            login: 'Copilot',
            name: 'Copilot',
          }),
          actor({ email: 'noreply@anthropic.com', login: 'claude', name: 'Claude' }),
          actor({ email: 'cursoragent@cursor.com', login: 'cursoragent', name: 'Cursor' }),
          actor({ email: 'codex@openai.com', login: 'codex', name: 'Codex' }),
          actor({ login: 'renovate[bot]', name: 'renovate' }),
          actor({
            email: '41898282+github-actions[bot]@users.noreply.github.com',
            name: 'github-actions[bot]',
          }),
        ],
      },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'Author', shortHash: 'aaaaaaa' }),
    ])

    expect(lines).toEqual(['- Author (@author)'])
  })

  it('should credit a co-author on a bot-authored commit', async () => {
    stubGitHub({
      authorsByHash: {
        aaaaaaa: [
          actor({ email: '1+audit-deps[bot]@users.noreply.github.com', name: 'audit-deps[bot]' }),
          actor({ login: 'human', name: 'Human' }),
        ],
      },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'audit-deps[bot]', shortHash: 'aaaaaaa' }),
    ])

    expect(lines).toEqual(['- Human (@human)'])
  })

  it('should list each login once, ignoring case, with the first name seen', async () => {
    stubGitHub({
      authorsByHash: {
        aaaaaaa: [actor({ login: 'GermanJablo', name: 'German' })],
        bbbbbbb: [actor({ email: 'germanjablo@users.noreply.github.com', name: 'German Jablo' })],
      },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'German', shortHash: 'aaaaaaa' }),
      makeCommit({ authorName: 'German Jablo', shortHash: 'bbbbbbb' }),
    ])

    expect(lines).toEqual(['- German (@GermanJablo)'])
  })

  it('should credit co-authors on a later commit by an already credited author', async () => {
    stubGitHub({
      authorsByHash: {
        aaaaaaa: [actor({ login: 'alex', name: 'Alex' })],
        bbbbbbb: [actor({ login: 'alex', name: 'Alex' }), actor({ login: 'sam', name: 'Sam' })],
      },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'Alex', shortHash: 'aaaaaaa' }),
      makeCommit({ authorName: 'Alex', shortHash: 'bbbbbbb' }),
    ])

    expect(lines).toEqual(['- Alex (@alex)', '- Sam (@sam)'])
  })

  it('should query commits in batches of 50', async () => {
    const commits = Array.from({ length: 51 }, (_, i) =>
      makeCommit({ authorName: `Dev${i}`, shortHash: `abc${String(i).padStart(4, '0')}` }),
    )
    const fetchMock = stubGitHub({
      authorsByHash: Object.fromEntries(
        commits.map((c, i) => [c.shortHash, [actor({ login: `dev${i}`, name: `Dev${i}` })]]),
      ),
    })

    const lines = await getContributorLines(commits)

    const graphqlCalls = fetchMock.mock.calls.filter(([url]) => String(url) === GRAPHQL_URL)
    expect(graphqlCalls).toHaveLength(2)
    expect(lines).toHaveLength(51)
    expect(lines[50]).toBe('- Dev50 (@dev50)')
  })

  it('should credit a linked actor without an email or name and skip an unlinked one', async () => {
    stubGitHub({
      authorsByHash: {
        aaaaaaa: [
          { email: null, name: null, user: { login: 'author' } },
          { email: null, name: 'Unknown', user: null },
        ],
      },
    })

    const lines = await getContributorLines([
      makeCommit({ authorName: 'Author', shortHash: 'aaaaaaa' }),
    ])

    expect(lines).toEqual(['- author (@author)'])
  })

  it('should warn when a commit has more authors than the query fetched', async () => {
    stubGitHub({
      authorsByHash: { aaaaaaa: [actor({ login: 'author', name: 'Author' })] },
      truncatedHashes: ['aaaaaaa'],
    })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    const lines = await getContributorLines([
      makeCommit({ authorName: 'Author', shortHash: 'aaaaaaa' }),
    ])

    expect(lines).toEqual(['- Author (@author)'])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Commit aaaaaaa has more than 100'))
  })

  it('should throw when the GraphQL query fails', async () => {
    stubGitHub({ graphqlErrors: [{ message: 'Something went wrong' }] })

    await expect(
      getContributorLines([makeCommit({ authorName: 'Author', shortHash: 'aaaaaaa' })]),
    ).rejects.toThrow('Failed to fetch commit authors')
  })
})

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
    stubGitHub({ authorsByHash: { '1234567': [actor({ login: 'dev', name: 'Dev' })] } })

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
      fromVersion: 'v4.0.0-beta.3',
      releaseTag: 'v4.1.0-beta.0',
      toVersion: 'HEAD',
    })

    expect(releaseTag).toBe('v4.1.0-beta.0')
    expect(changelog).toContain('compare/v4.0.0-beta.3...v4.1.0-beta.0')
    expect(releaseUrl).toContain('tag=v4.1.0-beta.0')
    expect(releaseUrl).toContain('prerelease=1')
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
    stubGitHub({})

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
    stubGitHub({})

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
    stubGitHub({})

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
    stubGitHub({})

    const { releaseNotes } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-beta.1',
      toVersion: 'v4.0.0-beta.2',
    })

    expect(releaseNotes).toContain('Rename the `foo` option to `bar`.')
    expect(releaseNotes).not.toContain('Written with AI')
  })

  it('should drop release bump commits from a HEAD range', async () => {
    vi.mocked(getLatestCommits).mockResolvedValueOnce([releaseBumpCommit, featureCommit])
    stubGitHub({ authorsByHash: { '1234567': [actor({ login: 'dev', name: 'Dev' })] } })

    const { changelog } = await generateReleaseNotes({
      fromVersion: 'v4.0.0-canary.9',
      releaseTag: 'v4.0.0-canary.11',
      toVersion: 'HEAD',
    })

    expect(changelog).toContain('add a new field')
    expect(changelog).not.toContain('v4.0.0-canary.10')
  })
})
