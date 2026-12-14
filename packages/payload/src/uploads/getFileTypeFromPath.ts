import type { Stats } from 'node:fs'

import { fileTypeFromBlob } from 'file-type'
import { openAsBlob } from 'node:fs'
import { stat } from 'node:fs/promises'

export const getFileTypeFromPath = async ({
  filePath,
  stats,
}: {
  filePath: string
  stats?: Stats
}) => {
  const fileStats = stats ?? (await stat(filePath))
  if (!fileStats.isFile()) {
    return
  }

  // A disk-backed Blob supports reading just the bytes needed for detection and avoids
  // fileTypeFromFile's dynamic import of strtok3, which standalone builds can omit.
  return fileTypeFromBlob(await openAsBlob(filePath))
}
