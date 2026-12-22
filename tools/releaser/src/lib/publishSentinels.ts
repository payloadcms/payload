import type { isVersionPublished } from './getPackageRegistryVersions.js'

import { defaultSleep } from './getPackageRegistryVersions.js'

const WAIT_TIMEOUT_MS = 10 * 60_000
const WAIT_INTERVAL_MS = 10_000

/**
 * Short names of the packages that stand for the whole publish. First and last cover
 * the set only because `runPublishSequence` publishes in list order and stops at the
 * first failure; `payload` is the package users install.
 */
export const getSentinelShortNames = ({
  publishList,
}: {
  publishList: readonly string[]
}): string[] => {
  const candidates = [publishList[0], 'payload', publishList.at(-1)]
  return [...new Set(candidates.filter((name): name is string => typeof name === 'string'))]
}

/**
 * Polls npm until every sentinel has `version`, because npm accepts a publish before
 * the version resolves. A registry error counts as not published yet. On timeout it
 * logs a warning and returns: the packages are already live, so the release must not
 * wait for a re-run.
 */
export const waitForSentinelVersions = async ({
  intervalMs = WAIT_INTERVAL_MS,
  isPublished,
  log,
  now = Date.now,
  sentinelNames,
  sleep = defaultSleep,
  timeoutMs = WAIT_TIMEOUT_MS,
  version,
}: {
  intervalMs?: number
  isPublished: typeof isVersionPublished
  log: (message: string) => void
  now?: () => number
  sentinelNames: string[]
  sleep?: (ms: number) => Promise<void>
  timeoutMs?: number
  version: string
}): Promise<void> => {
  const deadline = now() + timeoutMs
  let pendingNames = sentinelNames

  while (pendingNames.length) {
    const checks = await Promise.all(
      pendingNames.map(async (name) => {
        try {
          return { isReady: await isPublished({ name, version }), name }
        } catch (err: unknown) {
          log(
            `${name}@${version} registry check failed: ${err instanceof Error ? err.message : String(err)}`,
          )
          return { isReady: false, name }
        }
      }),
    )
    pendingNames = checks.filter((check) => !check.isReady).map((check) => check.name)

    if (!pendingNames.length) {
      break
    }
    if (now() >= deadline) {
      log(
        `::warning title=npm version not resolved::${pendingNames.join(', ')} did not resolve ${version} on npm within ${timeoutMs / 1000}s; continuing.`,
      )
      return
    }
    log(`Waiting for ${version} of ${pendingNames.join(', ')} to resolve on npm...`)
    await sleep(intervalMs)
  }
}
