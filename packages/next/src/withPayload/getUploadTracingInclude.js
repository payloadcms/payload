import { realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

// Next resolves tracing globs from the app directory. `next build apps/cms` leaves cwd unchanged.
const getProjectDir = () => {
  const [, bin, command, ...args] = process.argv
  if (command !== 'build' || path.basename(bin) !== 'next') {
    return process.cwd()
  }

  const directory = args.find(
    (arg) => !arg.startsWith('-') && statSync(arg, { throwIfNoEntry: false })?.isDirectory(),
  )
  return directory ? realpathSync(directory) : process.cwd()
}

// file-type v22 dynamically imports strtok3's Node entry when reading files on disk.
// Resolve each dependency from its parent to find Payload's copy even in isolated installs.
export const getUploadTracingInclude = () => {
  try {
    const fromNext = createRequire(import.meta.url ?? __filename)
    const fromPayload = createRequire(fromNext.resolve('payload'))
    const fromFileType = createRequire(fromPayload.resolve('file-type'))
    const directory = path.dirname(fromFileType.resolve('strtok3'))
    const relative = path.relative(getProjectDir(), directory).split(path.sep).join('/')

    return `${relative}/**/*.js`
  } catch {
    // A change to file-type's dependencies should not prevent loading the Next config.
    return undefined
  }
}
