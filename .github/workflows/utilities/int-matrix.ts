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
  /** Number of shards to split each database test into */
  shards: number
  /** Shard counts for databases that need a different number than `shards` */
  shardsByDatabase?: Record<string, number>
}

interface MatrixEntry {
  database: string
  /** Space-separated globs this database excludes */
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
    if (/\s/.test(glob)) {
      throw new Error(`Glob "${glob}" can't contain whitespace`)
    }

    for (const database of databases) {
      if (!config.databases.includes(database)) {
        throw new Error(`"${glob}" lists unknown database "${database}"`)
      }
    }
  }

  for (const database of Object.keys(config.shardsByDatabase ?? {})) {
    if (!config.databases.includes(database)) {
      throw new Error(`shardsByDatabase lists unknown database "${database}"`)
    }
  }

  for (const database of config.databases) {
    const totalShards = config.shardsByDatabase?.[database] ?? config.shards

    // 0 would skip this database without an error, and a fraction breaks `vitest --shard`
    if (!Number.isInteger(totalShards) || totalShards < 1) {
      throw new Error(`"${database}" needs a positive whole number of shards, got ${totalShards}`)
    }

    const exclude = limitedFiles
      .filter(({ databases }) => !databases.includes(database))
      .map(({ glob }) => glob)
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
