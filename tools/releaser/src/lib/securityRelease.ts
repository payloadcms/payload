import { execFileSync } from 'child_process'

/**
 * The bump commit carries this trailer to mark a security release. The tag points at
 * that commit, so the publish workflow reads the flag from git without a second input.
 */
export const SECURITY_RELEASE_TRAILER = 'Security-Release'

export const SECURITY_RELEASE_NOTICE =
  '⚠️ This release contains a set of critical security fixes. Please review the following notes and upgrade as soon as possible.'

export const prependSecurityNotice = ({
  isSecurityRelease,
  releaseNotes,
}: {
  isSecurityRelease: boolean
  releaseNotes: string
}): string => (isSecurityRelease ? `${SECURITY_RELEASE_NOTICE}\n\n${releaseNotes}` : releaseNotes)

/** Returns true when the commit at `ref` has a `Security-Release: true` trailer */
export const isSecurityReleaseCommit = (ref: string): boolean =>
  execFileSync(
    'git',
    ['log', '-1', `--format=%(trailers:key=${SECURITY_RELEASE_TRAILER},valueonly)`, ref],
    { encoding: 'utf8' },
  )
    .split('\n')
    .some((value) => value.trim().toLowerCase() === 'true')
