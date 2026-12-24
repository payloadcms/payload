/**
 * Integration Test Matrix Generation Utilities
 *
 * This module provides types and functions for generating the GitHub Actions
 * matrix configuration for integration tests.
 */

export interface LimitedFiles {
  /** Databases that run these files. Empty to run them on none. */
  databases: string[]
  /** Glob passed to `vitest --exclude` on every other database */
  glob: string
  /**
   * Runs these files in `tests-int-needs-build`, which waits for `build`, instead of in
   * `tests-int`, which doesn't. The glob has to be a whole directory, like `test/foo/**`. That job
   * starts no services, so only file-based databases like sqlite work there.
   */
  needsBuild?: boolean
}

export interface IntTestConfig {
  /** List of database adapters to test against */
  databases: string[]
  /**
   * One file per database. Dedicated jobs bypass limitedFiles, so any matching rule must
   * allow the database and have needsBuild unset or false.
   */
  dedicatedFiles?: Record<string, string>
  /** Test files that only run on some of the databases */
  limitedFiles?: LimitedFiles[]
  /** Number of regular shards per database, excluding dedicated and build-dependent jobs. */
  shards: (args: { db: string }) => number
}

interface MatrixEntry {
  database: string
  /** `vitest --exclude` flags for the files this database skips */
  exclude: string
  /** Vitest uses this as a path filter. A partial path can match files that regular shards also run. */
  file?: string
  shard: number
  'total-shards': number
}

interface NeedsBuildMatrixEntry {
  database: string
  /** `vitest` path filters for the files this database runs after `build` */
  files: string
}

interface Matrix<Entry> {
  include: Entry[]
}

/** Matrices for the `tests-int` and `tests-int-needs-build` jobs */
interface IntMatrices {
  int: Matrix<MatrixEntry>
  needsBuild: Matrix<NeedsBuildMatrixEntry>
}

function generateMatrices(config: IntTestConfig): IntMatrices {
  const int: MatrixEntry[] = []
  const needsBuild: NeedsBuildMatrixEntry[] = []
  const limitedFiles = config.limitedFiles ?? []

  for (const { databases, glob, needsBuild: entryNeedsBuild } of limitedFiles) {
    // The workflow pastes the glob into a shell command inside single quotes
    if (glob.includes("'")) {
      throw new Error(`Glob "${glob}" can't contain a single quote`)
    }

    for (const database of databases) {
      if (!config.databases.includes(database)) {
        throw new Error(`"${glob}" lists unknown database "${database}"`)
      }
    }

    // Vitest filters files by path, not by glob
    if (entryNeedsBuild && !glob.endsWith('/**')) {
      throw new Error(`"${glob}" needs a build, so it has to be a whole directory ending in /**`)
    }

    if (entryNeedsBuild && databases.length === 0) {
      throw new Error(`"${glob}" needs a build but lists no database to run on`)
    }
  }

  for (const database of config.databases) {
    const totalShards = config.shards({ db: database })

    // 0 would skip this database without an error, and a fraction breaks `vitest --shard`
    if (!Number.isInteger(totalShards) || totalShards < 1) {
      throw new Error(`"${database}" needs a positive whole number of shards, got ${totalShards}`)
    }

    const file = config.dedicatedFiles?.[database]
    const exclusions = limitedFiles
      .filter(({ databases, needsBuild }) => needsBuild || !databases.includes(database))
      .map(({ glob }) => glob)

    if (file) {
      if (file.includes("'") || !file.endsWith('int.spec.ts')) {
        throw new Error(`Expected an integration test file, got "${file}"`)
      }
      // Exclude the dedicated file from every regular shard on this database. Vitest needs
      // the same input list on each shard to avoid duplicates and gaps.
      int.push({ database, exclude: '', file, shard: 1, 'total-shards': 1 })
      exclusions.push(file)
    }

    const exclude = exclusions.map((glob) => `--exclude='${glob}'`).join(' ')

    for (let shard = 1; shard <= totalShards; shard++) {
      int.push({
        database,
        exclude,
        shard,
        'total-shards': totalShards,
      })
    }

    const files = limitedFiles
      .filter(({ databases, needsBuild }) => needsBuild && databases.includes(database))
      // `test/foo/**` becomes `test/foo/`, which matches the same files as a path filter
      .map(({ glob }) => `'${glob.slice(0, -'**'.length)}'`)
      .join(' ')

    if (files) {
      needsBuild.push({ database, files })
    }
  }

  return { int: { include: int }, needsBuild: { include: needsBuild } }
}

/**
 * Creates and outputs the integration test matrix configuration for GitHub Actions.
 * Prints the matrices as JSON to stdout for consumption by the CI workflow.
 *
 * @param config - Database list, shard counts and files limited to some databases
 */
export function createIntConfig(config: IntTestConfig): void {
  const matrices = generateMatrices(config)
  console.log(JSON.stringify(matrices))
}
