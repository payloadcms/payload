import fs from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { describe, expect, it } from 'vitest'

import { getFileByPath } from './getFileByPath.js'

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

describe('getFileByPath', () => {
  it.each([
    { mime: 'audio/mp4', name: 'tone.mp4' },
    { mime: 'audio/webm', name: 'tone.webm' },
    { mime: 'audio/x-m4a', name: 'tone.m4a' },
    { mime: 'video/mp4', name: 'video.mp4' },
    { mime: 'video/webm', name: 'video.webm' },
  ])('reads $name as $mime', async ({ mime, name }) => {
    const file = await getFileByPath(path.join(fixturesDir, name))

    expect(file?.mimetype).toBe(mime)
    expect(file?.size).toBe((await fs.stat(path.join(fixturesDir, name))).size)
  })
})
