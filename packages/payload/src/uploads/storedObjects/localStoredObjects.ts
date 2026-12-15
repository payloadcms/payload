import type { Stats } from 'node:fs'

import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import { Readable } from 'node:stream'

import type { StoredObjectReader } from './types.js'

import { StoredFileChangedError } from '../../errors/StoredFileChangedError.js'
import { resolveLocalSourcePath } from '../fileVersioning/localStorage.js'

const getLocalObjectVersion = ({ stats }: { stats: Stats }): string =>
  `${stats.size}-${stats.mtimeMs}`

const isNotFound = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'

/** Reads stored upload objects from a collection's `staticDir`. */
export const createLocalStoredObjectReader = ({
  staticDir,
}: {
  staticDir: string
}): StoredObjectReader => ({
  getObject: async ({ key, objectVersion, range, signal }) => {
    signal?.throwIfAborted()
    const { sourcePath } = await resolveLocalSourcePath({ key, staticDir })
    const stats = await fs.stat(sourcePath)
    const currentVersion = getLocalObjectVersion({ stats })

    if (objectVersion && objectVersion !== currentVersion) {
      throw new StoredFileChangedError()
    }

    const stream = createReadStream(sourcePath, {
      end: range.endByte - 1,
      signal,
      start: range.startByte,
    })

    return {
      objectVersion: currentVersion,
      // Node's web stream type is not the DOM `ReadableStream` type, but it is the same object.
      stream: Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>,
    }
  },
  headObject: async ({ key }) => {
    try {
      const { sourcePath } = await resolveLocalSourcePath({ key, staticDir })
      const stats = await fs.stat(sourcePath)

      return stats.isFile()
        ? { objectVersion: getLocalObjectVersion({ stats }), sizeInBytes: stats.size }
        : null
    } catch (error) {
      if (isNotFound(error)) {
        return null
      }

      throw error
    }
  },
})
