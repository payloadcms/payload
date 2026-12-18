import execa from 'execa'
import fse from 'fs-extra'
import path from 'node:path'

import type { CliArgs, PackageManager } from '../types.js'

const CLI_FLAG_PACKAGE_MANAGERS: readonly [keyof CliArgs, PackageManager][] = [
  ['--use-pnpm', 'pnpm'],
  ['--use-yarn', 'yarn'],
  ['--use-npm', 'npm'],
  ['--use-bun', 'bun'],
]

const LOCKFILE_PACKAGE_MANAGERS: readonly [string, PackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
]

export async function getPackageManager(args: {
  cliArgs?: CliArgs
  commandExistsFn?: (command: string) => Promise<boolean>
  env?: NodeJS.ProcessEnv
  existsSyncFn?: (filePath: string) => boolean
  projectDir: string
  versions?: Partial<NodeJS.ProcessVersions>
}): Promise<PackageManager> {
  const {
    cliArgs,
    commandExistsFn = commandExists,
    env = process.env,
    existsSyncFn = fse.existsSync,
    projectDir,
    versions = process.versions,
  } = args

  try {
    // 1. Explicit CLI flags always take precedence.
    for (const [flag, pm] of CLI_FLAG_PACKAGE_MANAGERS) {
      if (cliArgs?.[flag]) {
        return pm
      }
    }

    // 2. Existing project lockfiles govern existing/upgrade directories.
    for (const [lockfile, pm] of LOCKFILE_PACKAGE_MANAGERS) {
      if (existsSyncFn(path.join(projectDir, lockfile))) {
        return pm
      }
    }

    // 3. Honor the invoking package manager / runtime environment before falling back.
    const envPackageManager = getEnvironmentPackageManager(env, versions)
    if (envPackageManager) {
      return envPackageManager
    }

    // 4. Bare invocation fallback (e.g., `node cli.js` with no package-manager env).
    if (await commandExistsFn('pnpm')) {
      return 'pnpm'
    }

    return 'npm'
  } catch {
    return 'npm'
  }
}

/**
 * The command that installs every dependency listed in package.json.
 */
export function getInstallCommand(packageManager: PackageManager): string {
  if (packageManager === 'yarn') {
    return 'yarn'
  }
  if (packageManager === 'pnpm') {
    return 'pnpm install'
  }
  if (packageManager === 'bun') {
    return 'bun install'
  }
  return 'npm install --legacy-peer-deps'
}

/**
 * The prefix that runs a package.json script. npm needs `npm run <script>`, while
 * pnpm, yarn, and bun run scripts directly.
 */
export function getRunCommand(packageManager: PackageManager): string {
  return packageManager === 'npm' ? 'npm run' : packageManager
}

export function getEnvironmentPackageManager(
  env: NodeJS.ProcessEnv = process.env,
  versions: Partial<NodeJS.ProcessVersions> = process.versions,
): PackageManager | undefined {
  const userAgent = env.npm_config_user_agent || ''

  if (userAgent.startsWith('yarn')) {
    return 'yarn'
  }

  if (userAgent.startsWith('pnpm')) {
    return 'pnpm'
  }

  if (userAgent.startsWith('bun')) {
    return 'bun'
  }

  if (userAgent.startsWith('npm')) {
    return 'npm'
  }

  const execPath = env.npm_execpath || ''
  if (execPath) {
    const execName = path.basename(execPath).toLowerCase()
    if (execName.includes('yarn')) {
      return 'yarn'
    }
    if (execName.includes('pnpm')) {
      return 'pnpm'
    }
    if (execName === 'bun' || execName.startsWith('bun.')) {
      return 'bun'
    }
    if (execName === 'npm' || execName.startsWith('npm-') || execName.startsWith('npm.')) {
      return 'npm'
    }
  }

  if (versions?.bun) {
    return 'bun'
  }

  return undefined
}

async function commandExists(command: string): Promise<boolean> {
  try {
    await execa.command(process.platform === 'win32' ? `where ${command}` : `command -v ${command}`)
    return true
  } catch {
    return false
  }
}
