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
}

export interface IntTestConfig {
  /** List of database adapters to test against */
  databases: string[]
  /** Test files that only run on some of the databases */
  limitedFiles?: LimitedFiles[]
  /** Shards per database, as one number for all or a function that picks it per database */
  shards: ((args: { db: string }) => number) | number
}

interface MatrixEntry {
  database: string
  /** `vitest --exclude` flags for the files this database skips */
  exclude: string
  shard: number
  'total-shards': number
}

interface Matrix {
  include: MatrixEntry[]
}

function generateMatrix(config: IntTestConfig): Matrix {
  const include: MatrixEntry[] = []
  const limitedFiles = config.limitedFiles ?? []

  for (const { databases, glob } of limitedFiles) {
    // The workflow pastes the glob into a shell command inside single quotes
    if (glob.includes("'")) {
      throw new Error(`Glob "${glob}" can't contain a single quote`)
    }

    for (const database of databases) {
      if (!config.databases.includes(database)) {
        throw new Error(`"${glob}" lists unknown database "${database}"`)
      }
    }
  }

  for (const database of config.databases) {
    const totalShards =
      typeof config.shards === 'function' ? config.shards({ db: database }) : config.shards

    // 0 would skip this database without an error, and a fraction breaks `vitest --shard`
    if (!Number.isInteger(totalShards) || totalShards < 1) {
      throw new Error(`"${database}" needs a positive whole number of shards, got ${totalShards}`)
    }

    const exclude = limitedFiles
      .filter(({ databases }) => !databases.includes(database))
      // Quoted so the shell passes the glob to vitest instead of expanding it
      .map(({ glob }) => `--exclude='${glob}'`)
      .join(' ')

    for (let shard = 1; shard <= totalShards; shard++) {
      include.push({
        database,
        exclude,
        shard,
        'total-shards': totalShards,
      })
    }
  }

  return { include }
}

/**
 * Creates and outputs the integration test matrix configuration for GitHub Actions.
 * Prints the matrix JSON to stdout for consumption by the CI workflow.
 *
 * @param config - Database list, shard counts and files limited to some databases
 */
export function createIntConfig(config: IntTestConfig): void {
  const matrix = generateMatrix(config)
  console.log(JSON.stringify(matrix))
}
