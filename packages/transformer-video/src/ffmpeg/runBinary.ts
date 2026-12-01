import { spawn } from 'child_process'
import path from 'path'

import { VideoFrameError } from '../VideoFrameError.js'

/**
 * Runs a binary and returns its standard output.
 *
 * - A missing binary throws a plain error, because it is a setup problem.
 * - A non-zero exit throws a `VideoFrameError`, because the binary could not read the video.
 * - A run longer than `timeoutInMs` is stopped and throws a `VideoFrameError`.
 * - An aborted `signal` stops the run and throws the abort error.
 */
export async function runBinary({
  args,
  binaryPath,
  signal,
  timeoutInMs,
}: {
  args: string[]
  binaryPath: string
  signal: AbortSignal
  timeoutInMs: number
}): Promise<Buffer> {
  const timeoutSignal = AbortSignal.timeout(timeoutInMs)

  try {
    return await spawnAndCollect({
      args,
      binaryPath,
      signal: AbortSignal.any([signal, timeoutSignal]),
    })
  } catch (err) {
    if (timeoutSignal.aborted && !signal.aborted) {
      throw new VideoFrameError(`${path.basename(binaryPath)} timed out after ${timeoutInMs} ms`, {
        cause: err,
      })
    }

    throw err
  }
}

function spawnAndCollect({
  args,
  binaryPath,
  signal,
}: {
  args: string[]
  binaryPath: string
  signal: AbortSignal
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath, args, { signal, stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        reject(new Error(`video transformer: cannot run "${binaryPath}". Is it installed?`))
        return
      }

      reject(err)
    })

    child.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(stdout))
        return
      }

      if (code === null) {
        // Stopped by a signal, such as an abort; the 'error' event reports it.
        return
      }

      reject(
        new VideoFrameError(
          `${path.basename(binaryPath)} exited with code ${code}: ${Buffer.concat(stderr).toString('utf8').trim()}`,
        ),
      )
    })
  })
}
