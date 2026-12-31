/**
 * Publish-workflow entry point. Reads the committed version from the checked-out
 * tag, resolves each package's stable dist-tag (`latest` or `payload-3`) from npm,
 * generates release notes, builds, publishes to npm (fail-fast, idempotent,
 * topological order), waits up to 10 minutes for npm to resolve the new version,
 * then publishes the GitHub release. No version bump — the bump workflow already
 * committed and tagged the version this run publishes.
 *
 * Usage: pnpm release-ci [--dry-run]
 *
 * In --dry-run, build, npm publish, and the GitHub release are skipped (logged); the
 * dist-tag resolution and read-only notes preview still run.
 */
import minimist from 'minimist'
import semver from 'semver'
import { pathToFileURL } from 'url'

import type { Workspace } from './lib/getWorkspace.js'
import type { StableDistTag } from './lib/stableDistTag.js'

import { findChangelogBaseTag } from './lib/findChangelogBaseTag.js'
import { getPackageDetails } from './lib/getPackageDetails.js'
import { getDistTagVersion, isVersionPublished } from './lib/getPackageRegistryVersions.js'
import { getWorkspace } from './lib/getWorkspace.js'
import { listReleaseTags } from './lib/listReleaseTags.js'
import { PINNED_MAJOR, RELEASE_BRANCH } from './lib/pinnedMajor.js'
import { packagePublishList } from './lib/publishList.js'
import { getSentinelShortNames, waitForSentinelVersions } from './lib/publishSentinels.js'
import { isSecurityReleaseCommit, prependSecurityNotice } from './lib/securityRelease.js'
import { resolveStableDistTags } from './lib/stableDistTag.js'
import { generateReleaseNotes } from './utils/generateReleaseNotes.js'
import { isGitHubReleasePublished, publishGitHubRelease } from './utils/publishGitHubRelease.js'

// Templates and Next.js apps need @payloadcms/next to resolve alongside payload.
export const releaseSentinelShortNames = [
  ...getSentinelShortNames({ publishList: packagePublishList }),
  'next',
]

type ReleaseCiDeps = {
  findChangelogBaseTag: (args: { version: string }) => Promise<string | undefined>
  generateReleaseNotes: (args: {
    fromVersion?: string
    toVersion?: string
  }) => Promise<{ releaseNotes: string }>
  hasGithubToken: boolean
  isGitHubReleasePublished: typeof isGitHubReleasePublished
  /** Whether the release commit has the `Security-Release: true` trailer */
  isSecurityRelease: boolean
  listPackageNames: () => Promise<string[]>
  log: (message: string) => void
  publishGitHubRelease: (args: {
    branch: string
    makeLatest: boolean
    releaseNotes: string
    tag: string
  }) => Promise<{ releaseUrl: string }>
  resolveDistTags: (args: {
    names: string[]
    version: string
  }) => Promise<Map<string, StableDistTag>>
  /** Tag that triggered the workflow (`GITHUB_REF_NAME`). Required unless dry-run. */
  triggerTag: string | undefined
  /** Resolves when the sentinel packages resolve `version` on npm, or on timeout with a warning */
  waitForSentinelVersions: (args: { version: string }) => Promise<void>
  workspace: Pick<Workspace, 'build' | 'publish' | 'version'>
}

export const runReleaseCi = async ({
  deps,
  dryRun,
}: {
  deps: ReleaseCiDeps
  dryRun: boolean
}): Promise<void> => {
  const {
    findChangelogBaseTag,
    generateReleaseNotes,
    hasGithubToken,
    isGitHubReleasePublished,
    isSecurityRelease,
    listPackageNames,
    log,
    publishGitHubRelease,
    resolveDistTags,
    triggerTag,
    waitForSentinelVersions,
    workspace,
  } = deps

  // Fail fast before publishing: release notes and the GitHub release both need a
  // token, so a missing one must abort up front rather than after packages ship.
  if (!hasGithubToken) {
    throw new Error('GITHUB_TOKEN env var is required')
  }

  const version = await workspace.version()

  // Defense-in-depth: a tag from another major must never reach the stable dist-tag logic.
  if (semver.major(version) !== PINNED_MAJOR) {
    throw new Error(
      `release-ci is pinned to v${PINNED_MAJOR}; refusing to publish version ${version}.`,
    )
  }

  // Prereleases ship through the prerelease workflow; this flow only publishes stable tags.
  if (semver.prerelease(version) !== null) {
    throw new Error(`Refusing to publish prerelease version ${version}; stable versions only.`)
  }

  // npm publishes the package.json version, so a tag pushed on a commit with a
  // different version would silently skip as "already published".
  const releaseTag = `v${version}`
  const shouldCheckTriggerTag = !dryRun || triggerTag !== undefined
  if (shouldCheckTriggerTag && triggerTag !== releaseTag) {
    throw new Error(
      `Trigger tag ${triggerTag ?? '(missing)'} does not match package.json version ${releaseTag}.`,
    )
  }

  // A full rerun can regenerate SBOMs without moving npm dist-tags back to this version.
  if (!dryRun && (await isGitHubReleasePublished({ tag: releaseTag }))) {
    log(
      `::warning title=GitHub release already published::${releaseTag} is already published. Skipping npm and GitHub publication.`,
    )
    return
  }

  // Resolved before building so a registry failure or a missing 'payload' entry
  // stops the run before anything ships; a wrong 'latest' would move every default install.
  const distTags = await resolveDistTags({ names: await listPackageNames(), version })
  const payloadDistTag = distTags.get('payload')
  if (!payloadDistTag) {
    throw new Error(`No dist-tag resolved for 'payload'; refusing to publish ${version}.`)
  }

  log(`\n  Publishing ${version}${dryRun ? ' (dry-run)' : ''}`)
  for (const [name, distTag] of distTags) {
    log(`  ${name} -> ${distTag}`)
  }
  log('')

  const fromVersion = await findChangelogBaseTag({ version })
  if (!fromVersion) {
    throw new Error(`Could not determine changelog base tag for v${version}`)
  }

  const { releaseNotes: generatedNotes } = await generateReleaseNotes({
    fromVersion,
    toVersion: releaseTag,
  })
  const releaseNotes = prependSecurityNotice({ isSecurityRelease, releaseNotes: generatedNotes })
  if (isSecurityRelease) {
    log(`Security release: the notes start with the security notice`)
  }

  const makeLatest = payloadDistTag === 'latest'

  if (dryRun) {
    log(`[dry-run] would build all packages`)
    log(`[dry-run] would publish all packages with the dist-tags above`)
    log(`[dry-run] would wait for ${version} to resolve on npm`)
    log(
      `[dry-run] would publish GitHub release for ${releaseTag}${makeLatest ? '' : ' (not marked latest)'} with notes:\n${releaseNotes}`,
    )
    return
  }

  await workspace.build()
  await workspace.publish({ dryRun, tag: distTags })

  // The published release announces the version (issue comments, Discord, website),
  // so it waits until users can install it.
  await waitForSentinelVersions({ version })

  const { releaseUrl: publishedUrl } = await publishGitHubRelease({
    branch: RELEASE_BRANCH,
    makeLatest,
    releaseNotes,
    tag: releaseTag,
  })
  log(`GitHub release: ${publishedUrl}`)
}

async function main(): Promise<void> {
  const argv = minimist(process.argv.slice(2))
  const dryRun = Boolean(argv['dry-run'])
  const sentinelNames = (await getPackageDetails(releaseSentinelShortNames)).map((pkg) => pkg.name)

  await runReleaseCi({
    deps: {
      findChangelogBaseTag: ({ version }) =>
        findChangelogBaseTag({
          isPublished: isVersionPublished,
          listTags: listReleaseTags,
          version,
        }),
      generateReleaseNotes,
      hasGithubToken: Boolean(process.env.GITHUB_TOKEN),
      isGitHubReleasePublished,
      isSecurityRelease: isSecurityReleaseCommit('HEAD'),
      listPackageNames: async () =>
        (await getPackageDetails(packagePublishList)).map((pkg) => pkg.name),
      log: console.log,
      publishGitHubRelease,
      resolveDistTags: ({ names, version }) =>
        resolveStableDistTags({ getDistTagVersion, names, version }),
      triggerTag: process.env.GITHUB_REF_NAME,
      waitForSentinelVersions: ({ version }) =>
        waitForSentinelVersions({
          isPublished: isVersionPublished,
          log: console.log,
          sentinelNames,
          version,
        }),
      workspace: getWorkspace(),
    },
    dryRun,
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
