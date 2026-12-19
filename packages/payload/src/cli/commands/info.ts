import { execSync } from 'node:child_process'
import os from 'node:os'

import { getDependencies } from '../../index.js'
import { strictObject } from '../../utilities/zod.js'
import { PAYLOAD_PACKAGE_LIST } from '../../versions/payloadPackageList.js'
import { defineCLICommand } from '../defineCLICommand.js'

export const createInfoCommand = defineCLICommand({
  description: 'Print environment and dependency information.',
  handler: async ({ isJSON }) => {
    const dependencies = await getDependencies(process.cwd(), [
      ...PAYLOAD_PACKAGE_LIST,
      'next',
      'react',
      'react-dom',
    ])
    const resolvedDependencies = Array.from(dependencies.resolved.entries()).map(
      ([name, { version }]) => ({
        name,
        version,
      }),
    )

    const cpuCores = os.cpus().length
    const result = {
      binaries: {
        node: process.versions.node,
        npm: getBinaryVersion('npm'),
        pnpm: getBinaryVersion('pnpm'),
        yarn: getBinaryVersion('yarn'),
      },
      operatingSystem: {
        architecture: os.arch(),
        availableCPUCores: cpuCores > 0 ? cpuCores : null,
        availableMemoryMB: Math.ceil(os.totalmem() / 1024 / 1024),
        platform: os.platform(),
        version: os.version(),
      },
      packages: resolvedDependencies,
    }

    if (!isJSON) {
      const primaryDependencies = result.packages.filter(
        ({ name }) => name === 'payload' || name === 'next',
      )
      const otherDependencies = result.packages
        .filter(({ name }) => name !== 'payload' && name !== 'next')
        .sort((a, b) => a.name.localeCompare(b.name))
      const formattedDependencies = [...primaryDependencies, ...otherDependencies]
        .map(({ name, version }) => `  ${name}: ${version}`)
        .join('\n')

      // eslint-disable-next-line no-console
      console.log(`
Binaries:
  Node: ${result.binaries.node}
  npm: ${result.binaries.npm}
  Yarn: ${result.binaries.yarn}
  pnpm: ${result.binaries.pnpm}
Relevant Packages:
${formattedDependencies}
Operating System:
  Platform: ${result.operatingSystem.platform}
  Arch: ${result.operatingSystem.architecture}
  Version: ${result.operatingSystem.version}
  Available memory (MB): ${result.operatingSystem.availableMemoryMB}
  Available CPU cores: ${result.operatingSystem.availableCPUCores ?? 'N/A'}
`)
    }

    return { result }
  },
  helpGroup: 'Core commands',
  input: strictObject({}),
})

const getBinaryVersion = (binaryName: string): string => {
  try {
    // npm, pnpm and yarn are .cmd files on Windows, which only run in a shell
    return execSync(`${binaryName} --version`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return 'N/A'
  }
}
