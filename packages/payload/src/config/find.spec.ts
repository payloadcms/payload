import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { findConfig } from './find.js'

describe('findConfig', () => {
  let projectDir: string
  let originalConfigPath: string | undefined

  beforeEach(() => {
    projectDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'payload-find-config-')))
    originalConfigPath = process.env.PAYLOAD_CONFIG_PATH
    delete process.env.PAYLOAD_CONFIG_PATH
    vi.spyOn(process, 'cwd').mockReturnValue(projectDir)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (originalConfigPath === undefined) {
      delete process.env.PAYLOAD_CONFIG_PATH
    } else {
      process.env.PAYLOAD_CONFIG_PATH = originalConfigPath
    }
    fs.rmSync(projectDir, { force: true, recursive: true })
  })

  it('finds the config in the current directory when there is no tsconfig.json', () => {
    const configPath = path.join(projectDir, 'payload.config.ts')
    fs.writeFileSync(configPath, 'export default {}\n')

    expect(findConfig()).toBe(configPath)
  })

  it('uses the @payload-config path from tsconfig.json', () => {
    const configPath = path.join(projectDir, 'config', 'payload.config.ts')
    fs.mkdirSync(path.dirname(configPath))
    fs.writeFileSync(configPath, 'export default {}\n')
    fs.writeFileSync(
      path.join(projectDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { paths: { '@payload-config': ['./config/payload.config.ts'] } },
      }),
    )

    expect(findConfig()).toBe(configPath)
  })
})
