import semver from 'semver'

type Args = {
  branch: string
  fetchImpl?: typeof fetch
  /**
   * `false` sends `make_latest: 'false'`, so a v3 release does not displace a newer
   * major. `true` omits the field, so GitHub marks it latest by date and version.
   */
  makeLatest: boolean
  releaseNotes: string
  tag: string
}

type GitHubRelease = {
  draft: boolean
  id: number
  tag_name: string
}

const REPO = 'payloadcms/payload'
const PER_PAGE = 100

const getGitHubHeaders = () => ({
  Accept: 'application/vnd.github.v3+json',
  Authorization: `token ${process.env.GITHUB_TOKEN}`,
})

/** Looks up a published release directly by tag. Drafts return 404. */
export const isGitHubReleasePublished = async ({
  fetchImpl = fetch,
  tag,
}: {
  fetchImpl?: typeof fetch
  tag: string
}): Promise<boolean> => {
  const res = await fetchImpl(
    `https://api.github.com/repos/${REPO}/releases/tags/${encodeURIComponent(tag)}`,
    { headers: getGitHubHeaders(), method: 'GET' },
  )
  if (res.ok || res.status === 404) {
    await res.body?.cancel()
    return res.ok
  }
  throw new Error(`Failed to check whether ${tag} is published: ${await res.text()}`)
}

/**
 * Creates the GitHub release for `tag` as published, or publishes an existing draft
 * for it with these notes. An already-published release is left unchanged.
 */
export const publishGitHubRelease = async ({
  branch,
  fetchImpl = fetch,
  makeLatest,
  releaseNotes,
  tag,
}: Args): Promise<{ releaseUrl: string }> => {
  const existing = await findReleaseByTag({ fetchImpl, tag })

  // Only a still-draft release is safe to overwrite. A published one means this is a
  // re-run after success: keep its live notes, and return so the SBOM jobs still run.
  if (existing && !existing.draft) {
    console.log(
      `::warning title=GitHub release already published::${tag} is already published and was left unchanged. Edit it manually if an update is intended.`,
    )
    return { releaseUrl: `https://github.com/${REPO}/releases/tag/${tag}` }
  }

  if (existing) {
    console.log(`📝 Found existing draft release for ${tag}; updating and publishing it.`)
  }

  // https://docs.github.com/en/rest/releases/releases?apiVersion=2022-11-28
  const url = existing
    ? `https://api.github.com/repos/${REPO}/releases/${existing.id}`
    : `https://api.github.com/repos/${REPO}/releases`

  // A prerelease is never marked "Latest", so it cannot displace the stable line. A
  // hand-made draft can carry the wrong flag, so the PATCH sets it too.
  const isPrerelease = semver.prerelease(tag) !== null
  const makeLatestField = makeLatest ? {} : { make_latest: 'false' }

  const res = await fetchImpl(url, {
    body: JSON.stringify(
      existing
        ? {
            body: releaseNotes,
            draft: false,
            name: tag,
            prerelease: isPrerelease,
            ...makeLatestField,
          }
        : {
            name: tag,
            body: releaseNotes,
            draft: false,
            generate_release_notes: false,
            ...makeLatestField,
            prerelease: isPrerelease,
            tag_name: tag,
            target_commitish: branch,
          },
    ),
    headers: getGitHubHeaders(),
    method: existing ? 'PATCH' : 'POST',
  })

  if (!res.ok) {
    throw new Error(`Failed to ${existing ? 'update' : 'create'} release: ${await res.text()}`)
  }

  const resBody: unknown = await res.json()

  if (!hasHtmlUrl(resBody)) {
    throw new Error('GitHub release response has no html_url')
  }

  return { releaseUrl: resBody.html_url }
}

// GET /releases/tags/{tag} returns 404 for DRAFT releases, so we list and match
// instead. The list is newest-first by created_at and a draft we would update was
// created recently, so it sits on the first page — we scan only the newest page to
// stay O(1) as the release history grows. A match buried deeper would require ~100
// releases created after the draft, which is implausible for a re-run.
const findReleaseByTag = async ({
  fetchImpl,
  tag,
}: {
  fetchImpl: typeof fetch
  tag: string
}): Promise<GitHubRelease | undefined> => {
  const res = await fetchImpl(
    `https://api.github.com/repos/${REPO}/releases?per_page=${PER_PAGE}&page=1`,
    {
      headers: getGitHubHeaders(),
      method: 'GET',
    },
  )

  if (!res.ok) {
    throw new Error(`Failed to list releases: ${await res.text()}`)
  }

  const releases: unknown = await res.json()

  if (!isGitHubReleaseList(releases)) {
    throw new Error('Unexpected GitHub releases list response')
  }

  return releases.find((release) => release.tag_name === tag)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const hasHtmlUrl = (body: unknown): body is { html_url: string } =>
  isRecord(body) && typeof body.html_url === 'string'

const isGitHubReleaseList = (body: unknown): body is GitHubRelease[] =>
  Array.isArray(body) &&
  body.every(
    (item: unknown) =>
      isRecord(item) &&
      typeof item.id === 'number' &&
      typeof item.draft === 'boolean' &&
      typeof item.tag_name === 'string',
  )
