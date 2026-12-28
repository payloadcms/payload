import path from 'node:path'
import { describe, expect, it } from 'vitest'

import type { CliArgs } from '../types.js'

import { getEnvironmentPackageManager, getPackageManager } from './get-package-manager.js'

const makeExistsFor = (files: string[]) => (filePath: string) =>
  files.includes(path.basename(filePath))

describe('getPackageManager', () => {
  it('prefers explicit CLI flags over lockfiles and environment', async () => {
    const pm = await getPackageManager({
      cliArgs: { _: [], '--use-bun': true } as CliArgs,
      commandExistsFn: async () => true,
      env: { npm_config_user_agent: 'pnpm/12.16.1 npm/? node/? darwin x64' },
      existsSyncFn: makeExistsFor(['pnpm-lock.yaml', 'package-lock.json']),
      projectDir: '/project',
      versions: {},
    })

    expect(pm).toBe('bun')
  })

  it('prefers --use-npm over pnpm-lock.yaml', async () => {
    const pm = await getPackageManager({
      cliArgs: { _: [], '--use-npm': true } as CliArgs,
      commandExistsFn: async () => true,
      env: { npm_config_user_agent: 'pnpm/12.16.1' },
      existsSyncFn: makeExistsFor(['pnpm-lock.yaml']),
      projectDir: '/project',
      versions: {},
    })

    expect(pm).toBe('npm')
  })

  it.each([
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['package-lock.json', 'npm'],
    ['bun.lock', 'bun'],
    ['bun.lockb', 'bun'],
  ] as const)('detects %s lockfile as %s over invoking user agent', async (lockfile, expected) => {
    const pm = await getPackageManager({
      commandExistsFn: async () => true,
      env: { npm_config_user_agent: 'npm/10.0.0 node/v24.0.0' },
      existsSyncFn: makeExistsFor([lockfile]),
      projectDir: '/project',
      versions: {},
    })

    expect(pm).toBe(expected)
  })

  it.each([
    ['bun/1.4.4 npm/? node/v26.3.0 darwin x64', 'bun'],
    ['npm/12.2.3 node/v26.3.0 darwin x64 workspaces/false', 'npm'],
    ['pnpm/12.16.1 npm/? node/? darwin x64', 'pnpm'],
    ['yarn/4.5.0 npm/? node/v24.0.0', 'yarn'],
  ] as const)(
    'uses invoking environment (%s -> %s) even when pnpm is installed on PATH',
    async (userAgent, expected) => {
      const pm = await getPackageManager({
        commandExistsFn: async () => true,
        env: { npm_config_user_agent: userAgent },
        existsSyncFn: () => false,
        projectDir: '/new-project',
        versions: { bun: '1.4.4' },
      })

      expect(pm).toBe(expected)
    },
  )

  it('detects bun from process.versions.bun when user agent and execpath are unset', async () => {
    const pm = await getPackageManager({
      commandExistsFn: async () => true,
      env: {},
      existsSyncFn: () => false,
      projectDir: '/new-project',
      versions: { bun: '1.4.4' },
    })

    expect(pm).toBe('bun')
  })

  it('falls back to pnpm on PATH only when no flag, lockfile, or env is present', async () => {
    const pmWithPnpm = await getPackageManager({
      commandExistsFn: async (cmd) => cmd === 'pnpm',
      env: {},
      existsSyncFn: () => false,
      projectDir: '/new-project',
      versions: {},
    })
    expect(pmWithPnpm).toBe('pnpm')

    const pmWithoutPnpm = await getPackageManager({
      commandExistsFn: async () => false,
      env: {},
      existsSyncFn: () => false,
      projectDir: '/new-project',
      versions: {},
    })
    expect(pmWithoutPnpm).toBe('npm')
  })
})

describe('getEnvironmentPackageManager', () => {
  it('falls back to npm_execpath when npm_config_user_agent is missing', () => {
    expect(getEnvironmentPackageManager({ npm_execpath: '/Users/u/.bun/bin/bun' }, {})).toBe('bun')
    expect(
      getEnvironmentPackageManager({ npm_execpath: '/usr/local/lib/node_modules/npm/bin/npm-cli.js' }, {}),
    ).toBe('npm')
    expect(getEnvironmentPackageManager({ npm_execpath: '/usr/local/bin/pnpm' }, {})).toBe('pnpm')
    expect(getEnvironmentPackageManager({ npm_execpath: '/usr/local/bin/yarn.js' }, {})).toBe('yarn')
  })

  it('returns undefined when no package manager environment is detected', () => {
    expect(getEnvironmentPackageManager({}, {})).toBeUndefined()
  })
})
