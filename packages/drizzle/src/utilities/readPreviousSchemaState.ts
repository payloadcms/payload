import fs from 'fs'
import path from 'path'

import type { DrizzleSnapshotJSON, RequireDrizzleKit } from '../types.js'

/**
 * Reads the schema state that the last migration left behind, from the snapshot (`.json`) files
 * in the migrations directory. Returns `undefined` when there are none.
 *
 * Snapshots are converted to the current drizzle-kit format in memory, so files written by older
 * versions keep working and are never rewritten. Postgres stores delta snapshots, so its state is
 * rebuilt from the whole folder; SQLite stores full states, so the newest file is the state.
 */
export const readPreviousSchemaState = async ({
  dir,
  kit,
  shouldIncludeFile,
}: {
  dir: string
  kit: Awaited<ReturnType<RequireDrizzleKit>>
  /** Excludes JSON files that predefined migrations write next to the snapshots. */
  shouldIncludeFile?: (fileName: string) => boolean
}): Promise<DrizzleSnapshotJSON | undefined> => {
  if (!fs.existsSync(dir)) {
    return undefined
  }

  const files: Record<string, unknown> = {}

  for (const fileName of fs.readdirSync(dir).sort()) {
    if (!fileName.endsWith('.json') || (shouldIncludeFile && !shouldIncludeFile(fileName))) {
      continue
    }

    const contents: unknown = JSON.parse(fs.readFileSync(path.join(dir, fileName), 'utf8'))

    if (isSnapshot(contents)) {
      files[fileName] = contents
    }
  }

  const fileNames = Object.keys(files)

  if (!fileNames.length) {
    return undefined
  }

  const { snapshots } = await kit.upSnapshots(files)

  if (!kit.reconstruct) {
    return snapshots[fileNames.at(-1)!]
  }

  return kit.reconstruct(snapshots)
}

const isSnapshot = (value: unknown): boolean =>
  !!value && typeof value === 'object' && 'dialect' in value && 'id' in value
