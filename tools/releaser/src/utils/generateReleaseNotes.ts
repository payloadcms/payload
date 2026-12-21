import type { GitCommit } from 'changelogen'

import { execSync } from 'child_process'
import minimist from 'minimist'
import semver from 'semver'

import { getLatestCommits } from './getLatestCommits.js'
import { getRecommendedBump } from './getRecommendedBump.js'

type Args = {
  bump?: 'major' | 'minor' | 'patch' | 'prerelease'
  dryRun?: boolean
  fromVersion?: string
  /**
   * Version (with 'v' prefix) that labels the notes. Set it when the range ends
   * before its tag exists; bump derivation is skipped.
   */
  releaseTag?: string
  toVersion?: string
}

type ChangelogResult = {
  /**
   * The changelog content, does not include contributors
   */
  changelog: string
  /**
   * The release notes, includes contributors. This is the content used for the releaseUrl
   */
  releaseNotes: string
  /**
   * The release tag, includes prefix 'v'
   */
  releaseTag: string
  /**
   * URL to open releases/new with the changelog pre-filled
   */
  releaseUrl: string
}

export const generateReleaseNotes = async (args: Args = {}): Promise<ChangelogResult> => {
  const { bump, dryRun, toVersion = 'HEAD' } = args

  const fromVersion =
    args.fromVersion || execSync('git describe --match "v*" --tags --abbrev=0').toString().trim()

  const isTaggedRelease = toVersion.startsWith('v') && semver.valid(toVersion) !== null
  const knownReleaseTag = args.releaseTag || (isTaggedRelease ? toVersion : undefined)
  const tag = (knownReleaseTag || fromVersion).match(/-(\w+)\.\d+$/)?.[1] || 'latest'

  let recommendedBump: Awaited<ReturnType<typeof getRecommendedBump>> | undefined
  if (!knownReleaseTag) {
    recommendedBump =
      tag !== 'latest' ? 'prerelease' : await getRecommendedBump(fromVersion, toVersion)
  }

  if (bump && recommendedBump && bump !== recommendedBump) {
    console.log(`WARNING: Recommended bump is '${recommendedBump}', but you specified '${bump}'`)
  }

  const calculatedBump = bump || recommendedBump

  let proposedReleaseVersion = knownReleaseTag
  if (!proposedReleaseVersion) {
    if (!calculatedBump) {
      throw new Error('Could not determine bump type')
    }
    proposedReleaseVersion = 'v' + semver.inc(fromVersion, calculatedBump, undefined, tag)
  }

  console.log(`Generating release notes for ${fromVersion} to ${toVersion}...`)

  console.log({
    fromVersion,
    proposedVersion: proposedReleaseVersion,
    recommendedBump,
    tag,
    toVersion,
  })

  // Release bump commits are never changelog items, so a HEAD preview and the
  // tagged range it becomes produce the same notes.
  const conventionalCommits = (await getLatestCommits(fromVersion, toVersion)).filter(
    (commit) =>
      !(commit.type === 'chore' && commit.scope === 'release' && semver.valid(commit.description)),
  )

  const commitTypesForChangelog = [
    'feat',
    'fix',
    'perf',
    'refactor',
    'docs',
    'style',
    'test',
    'templates',
    'examples',
    'build',
    'ci',
    'chore',
    'breaking',
  ] as const

  type Section = (typeof commitTypesForChangelog)[number]

  const emojiHeaderMap: Record<Section, string> = {
    breaking: '⚠️ BREAKING CHANGES',
    build: '🔨 Build',
    chore: '🏡 Chores',
    ci: '⚙️ CI',
    docs: '📚 Documentation',
    examples: '📓 Examples',
    feat: '🚀 Features',
    fix: '🐛 Bug Fixes',
    perf: '⚡ Performance',
    refactor: '🛠 Refactors',
    style: '🎨 Styles',
    templates: '📝 Templates',
    test: '🧪 Tests',
  }

  const sections = conventionalCommits.reduce(
    (sections, c) => {
      if (c.isBreaking) {
        if (!sections.breaking) {
          sections.breaking = []
        }
        sections.breaking.push(c)
      }

      const typedCommitType: Section = c.type as Section

      // Ignore template bump PRs formatted as "templates: bump for vX.X.X"
      if (c.description.includes('bump for v')) {
        return sections
      }

      if (commitTypesForChangelog.includes(typedCommitType)) {
        if (!sections[typedCommitType]) {
          sections[typedCommitType] = []
        }
        sections[typedCommitType].push(c)
      }

      return sections
    },
    {} as Record<Section, GitCommit[]>,
  )

  if (knownReleaseTag && !Object.values(sections).some((commits) => commits.length > 0)) {
    console.log(`WARNING: No changelog items between ${fromVersion} and ${toVersion}`)
  }

  // Sort commits by scope, unscoped first
  Object.values(sections).forEach((section) => {
    section.sort((a, b) => (a.scope || '').localeCompare(b.scope || ''))
  })

  const stringifiedSections = Object.fromEntries(
    Object.entries(sections).map(([key, commits]) => [
      key,
      commits.map((commit) => formatCommitForChangelog(commit, key === 'breaking')),
    ]),
  )

  // Fetch commits for fromVersion to toVersion
  const contributors = await createContributorSection(conventionalCommits)

  const yyyyMMdd = new Date().toISOString().split('T')[0]
  // Might need to swap out HEAD for the new proposed version
  let changelog = `## [${proposedReleaseVersion}](https://github.com/payloadcms/payload/compare/${fromVersion}...${proposedReleaseVersion}) (${yyyyMMdd})\n\n\n`

  for (const section of commitTypesForChangelog) {
    if (stringifiedSections[section]?.length) {
      changelog += `### ${emojiHeaderMap[section]}\n\n${stringifiedSections[section].join('\n')}\n\n`
    }
  }

  // Add contributors after writing to file
  const releaseNotes = changelog + contributors

  let releaseUrl = `https://github.com/payloadcms/payload/releases/new?tag=${proposedReleaseVersion}&title=${proposedReleaseVersion}&body=${encodeURIComponent(releaseNotes)}`
  if (tag !== 'latest') {
    releaseUrl += `&prerelease=1`
  }

  return {
    changelog,
    releaseNotes,
    releaseTag: proposedReleaseVersion,
    releaseUrl,
  }
}

// Helper functions

async function createContributorSection(commits: GitCommit[]): Promise<string> {
  console.log('Fetching contributors...')
  const contributors = await getContributors(commits)
  if (!contributors.length) {
    return ''
  }

  let contributorsSection = `### 🤝 Contributors\n\n`

  for (const contributor of contributors) {
    contributorsSection += `- ${contributor.name} (@${contributor.username})\n`
  }

  return contributorsSection
}

async function getContributors(commits: GitCommit[]): Promise<Contributor[]> {
  const contributors: Contributor[] = []
  const emails = new Set<string>()

  const headers = {
    Accept: 'application/vnd.github.v3+json',
    Authorization: `token ${process.env.GITHUB_TOKEN}`,
  }

  for (const commit of commits) {
    console.log(`Fetching details for ${commit.message} - ${commit.shortHash}`)
    if (emails.has(commit.author.email) || commit.author.name.includes('[bot]')) {
      continue
    }

    const res = await fetch(
      `https://api.github.com/repos/payloadcms/payload/commits/${commit.shortHash}`,
      {
        headers,
      },
    )

    if (!res.ok) {
      console.error(await res.text())
      console.log(`Failed to fetch commit: ${res.status} ${res.statusText}`)
      continue
    }

    const { author } = (await res.json()) as { author: { email: string; login: string } }

    if (!contributors.some((c) => c.username === author.login)) {
      contributors.push({ name: commit.author.name, username: author.login })
    }
    emails.add(author.email)

    // Check git commit for 'Co-authored-by:' lines
    const coAuthorPattern = /Co-authored-by: (?<name>[^<]+) <(?<email>[^>]+)>/g
    const coAuthors = Array.from(
      commit.body.matchAll(coAuthorPattern),
      (match) => match.groups,
    ).filter((e) => !e?.email?.includes('[bot]')) as { email: string; name: string }[]

    if (!coAuthors.length) {
      continue
    }

    console.log(
      `Fetching co-author details for hash: ${commit.shortHash}. Co-authors:`,
      coAuthors.map((c) => c.email).join(', '),
    )

    // Attempt to co-authors by email
    await Promise.all(
      (coAuthors || [])
        .map(async ({ name, email }) => {
          // Check if this co-author has already been added
          if (emails.has(email)) {
            return null
          }

          // Get co-author's GitHub username by email
          try {
            const response = await fetch(
              `https://api.github.com/search/users?q=${encodeURIComponent(email)}+in:email`,
              {
                headers,
              },
            )

            if (!response.ok) {
              console.log('Bad response from GitHub API fetching co-author by email')
              console.error(response.status)
              return null
            }

            const data = (await response.json()) as { items?: { login: string }[] }
            const user = data.items?.[0]

            if (!user) {
              return null
            }

            console.log(`Found co-author by email: ${user.login}`)

            if (!contributors.some((c) => c.username === user.login)) {
              contributors.push({ name, username: user.login })
            }
            emails.add(email)
            return user.login
          } catch (error) {
            console.log(`ERROR: Failed to fetch co-author by email`)
            console.error(error)
            return null
          }
        })
        .filter(Boolean),
    )
  }
  return contributors
}

type Contributor = { name: string; username: string }

function formatCommitForChangelog(commit: GitCommit, includeBreakingNotes = false): string {
  const { description, isBreaking, references, scope } = commit

  let formatted = `* ${scope ? `**${scope}:** ` : ''}${description}`
  references.forEach((ref) => {
    if (ref.type === 'pull-request') {
      // /issues will redirect to /pulls if the issue is a PR
      formatted += ` ([${ref.value}](https://github.com/payloadcms/payload/issues/${ref.value.replace('#', '')}))`
    }

    if (ref.type === 'hash') {
      const shortHash = ref.value.slice(0, 7)
      formatted += ` ([${shortHash}](https://github.com/payloadcms/payload/commit/${shortHash}))`
    }
  })

  if (isBreaking && includeBreakingNotes) {
    const notes = getBreakingChangeNotes(commit)
    if (notes) {
      // Indent so the notes render inside the list item
      formatted += `\n\n${notes
        .split('\n')
        .map((line) => `  ${line}`)
        .join('\n')}\n\n`
    }
  }

  return formatted
}

const BREAKING_HEADING_PATTERN = /^##\s*breaking\b/i
const SECTION_END_PATTERN = /^(?:#{1,2}\s|-{3,}\s*$)/
const CODE_FENCE_PATTERN = /^\s*(?:```|~~~)/
/** changelogen runs `git log --name-status`, which appends `M\tpath` lines to each body */
const NAME_STATUS_PATTERN = /^[ACDMRTUXB]\d*\t/
/** Match whole attribution lines so migration instructions with a similar opening stay. */
const AI_ATTRIBUTION_PATTERN =
  /^(?:drafted|generated|redacted|written)\s+(?:by|with)\s+(?:AI(?:\s+\((?:Claude Code|Codex)\))?(?:\. The measurements were also run by AI)?|Claude(?: Code)?|\[Claude Code\]\(https?:\/\/[^\s)]+\))[.!]?$/iu
/** Claude Code on the web appends its session link after the attribution line */
const CLAUDE_SESSION_LINK_PATTERN = /^https:\/\/claude\.ai\/code\/session_\w+$/

/**
 * Returns the text under the body's `## Breaking Changes` heading, up to the next
 * H1/H2 or horizontal rule (GitHub puts one before squash trailers). Uses the first
 * paragraph when the heading is missing.
 */
function getBreakingChangeNotes(commit: GitCommit): string {
  const lines = commit.body.split('\n')
  const headingIndex = lines.findIndex((line) => BREAKING_HEADING_PATTERN.test(line))

  if (headingIndex === -1) {
    console.log(
      `WARNING: Breaking commit ${commit.shortHash} has no '## Breaking Changes' section, using first paragraph`,
    )
    const firstParagraph = dropTrailingAiAttribution(commit.body.split('\n\n')[0] ?? '')
    // Remove random trailing quotes that sometimes appear
    return firstParagraph.endsWith('"') ? firstParagraph.slice(0, -1) : firstParagraph
  }

  const sectionLines: string[] = []
  let isInCodeFence = false
  for (const line of lines.slice(headingIndex + 1)) {
    if (NAME_STATUS_PATTERN.test(line)) {
      break
    }
    if (CODE_FENCE_PATTERN.test(line)) {
      isInCodeFence = !isInCodeFence
    }
    if (!isInCodeFence && SECTION_END_PATTERN.test(line)) {
      break
    }
    sectionLines.push(line)
  }

  return dropTrailingAiAttribution(sectionLines.join('\n'))
}

/** Trims the text and removes AI attribution lines at its end */
function dropTrailingAiAttribution(text: string): string {
  const lines = text.split('\n')
  let end = lines.length
  while (end > 0 && isBlankOrAiAttribution(lines[end - 1] ?? '')) {
    end--
  }
  return lines.slice(0, end).join('\n').trim()
}

function isBlankOrAiAttribution(line: string): boolean {
  const trimmed = line.trim()
  const text = trimmed.replace(/^[\s>*_]*(?:🤖\s*)?/u, '').replace(/[\s*_]+$/u, '')
  return !trimmed || AI_ATTRIBUTION_PATTERN.test(text) || CLAUDE_SESSION_LINK_PATTERN.test(trimmed)
}

// module import workaround for ejs
if (import.meta.url === `file://${process.argv[1]}`) {
  // This module is being run directly
  const { bump, fromVersion, toVersion } = minimist(process.argv.slice(2))
  generateReleaseNotes({
    bump,
    dryRun: false,
    fromVersion,
    toVersion,
  })
    .then(() => {
      console.log('Done')
    })
    .catch((err) => {
      console.error(err)
    })
}
