import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { PayloadRequest } from '../../types/index.js'

import { fileExists } from '../fileExists.js'
import { collectStoredFiles, scheduleUnreferencedFileCleanup } from './cleanup.js'

describe('scheduleUnreferencedFileCleanup', () => {
  let staticDir: string

  beforeEach(async () => {
    staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'payload-cleanup-'))
  })

  afterEach(async () => {
    await fs.rm(staticDir, { force: true, recursive: true })
  })

  const cleanUp = async ({ disableLocalStorage }: { disableLocalStorage: boolean }) => {
    const collection = {
      slug: 'media',
      flattenedFields: [],
      upload: { disableLocalStorage, staticDir },
    } as unknown as SanitizedCollectionConfig
    const req = {
      payload: {
        config: { routes: { api: '/api' } },
        db: { find: vi.fn(async () => ({ docs: [] })) },
        logger: { error: vi.fn() },
      },
    } as unknown as PayloadRequest
    // Saved locally as old.txt. Its file was replaced after local storage was disabled, and the
    // original of the first upload is still saved.
    const doc = {
      filename: 'report.txt',
      original: { filename: 'old.txt', url: '/api/media/file/old.txt' },
      url: '/api/media/file/report.txt',
    }

    const candidates = await collectStoredFiles({ collection, doc, req })
    await scheduleUnreferencedFileCleanup({ candidates, collection, req })

    expect(req.payload.logger.error).not.toHaveBeenCalled()
  }

  it('should keep a local file with the same name when local storage is disabled', async () => {
    const filePath = path.join(staticDir, 'report.txt')
    await fs.writeFile(filePath, 'an unrelated local file')

    await cleanUp({ disableLocalStorage: true })

    expect(await fileExists(filePath)).toBe(true)
  })

  it('should delete the local file when local storage is enabled', async () => {
    const filePath = path.join(staticDir, 'report.txt')
    await fs.writeFile(filePath, 'report')

    await cleanUp({ disableLocalStorage: false })

    expect(await fileExists(filePath)).toBe(false)
  })
})
