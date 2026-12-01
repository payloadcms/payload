import type { IncomingMessage, ServerResponse } from 'http'
import type { AddressInfo } from 'net'
import type { FileSource } from 'payload'

import { randomBytes } from 'crypto'
import http from 'http'
import { Readable } from 'stream'

/** The most bytes one response sends. */
const MAX_RESPONSE_BYTES = 256 * 1024

export type ServedFileSource = {
  close: () => Promise<void>
  /** The first error from `source`, if any. ffmpeg sees only a failed request. */
  getSourceError: () => unknown
  url: string
}

/**
 * Serves a `FileSource` on `127.0.0.1` over HTTP with byte ranges, so ffmpeg reads only the parts
 * of the video it needs (the index and the frames near the seek time) and not the whole file.
 * Each `Range` request becomes one `source.streamFile({ startByte, numberOfBytes })`.
 *
 * The URL has a random token for each run, and other paths get a 404. Another process on the
 * host can find the port, but not the token, so it cannot read the video.
 */
export async function serveFileSource({
  source,
}: {
  source: FileSource
}): Promise<ServedFileSource> {
  let sourceError: unknown
  const pathPrefix = `/${randomBytes(16).toString('hex')}/`

  const server = http.createServer((req, res) => {
    if (!req.url?.startsWith(pathPrefix)) {
      res.writeHead(404)
      res.end()
      return
    }

    void handleRequest({ req, res, source }).catch((err: unknown) => {
      sourceError ??= err

      if (!res.headersSent) {
        res.writeHead(500)
      }

      res.destroy()
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })

  const { port } = server.address() as AddressInfo

  return {
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
    getSourceError: () => sourceError,
    url: `http://127.0.0.1:${port}${pathPrefix}${encodeURIComponent(source.filename)}`,
  }
}

async function handleRequest({
  req,
  res,
  source,
}: {
  req: IncomingMessage
  res: ServerResponse
  source: FileSource
}): Promise<void> {
  const size = source.sizeInBytes
  const range = parseRange({ header: req.headers.range, size })

  if (range === 'unsatisfiable') {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` })
    res.end()
    return
  }

  // ffmpeg asks for "from here to the end" and closes the connection when it seeks. Without a
  // bound, the socket buffers fill with bytes ffmpeg never reads, so send at most one chunk; ffmpeg
  // asks again for the next one.
  const startByte = range?.startByte ?? 0
  const endByte = Math.min(range?.endByte ?? size - 1, startByte + MAX_RESPONSE_BYTES - 1)
  const numberOfBytes = Math.max(0, endByte - startByte + 1)

  res.writeHead(206, {
    'Accept-Ranges': 'bytes',
    'Content-Length': String(numberOfBytes),
    'Content-Range': `bytes ${startByte}-${endByte}/${size}`,
    'Content-Type': source.mimeType,
  })

  if (req.method === 'HEAD' || numberOfBytes === 0) {
    res.end()
    return
  }

  // ffmpeg closes the connection when it seeks somewhere else; stop reading the source then.
  const abortController = new AbortController()

  res.once('close', () => abortController.abort())

  const body = Readable.fromWeb(
    (await source.streamFile({
      numberOfBytes,
      signal: abortController.signal,
      startByte,
    })) as never,
  )

  res.once('close', () => body.destroy())

  await new Promise<void>((resolve, reject) => {
    body.once('error', (err) => (abortController.signal.aborted ? resolve() : reject(err)))
    body.once('end', resolve)
    res.once('close', resolve)
    body.pipe(res)
  })
}

/** Parses a single `bytes=start-end`, `bytes=start-` or `bytes=-suffix` range. */
function parseRange({
  header,
  size,
}: {
  header: string | undefined
  size: number
}): 'unsatisfiable' | { endByte: number; startByte: number } | undefined {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/)

  if (!match) {
    return undefined
  }

  const [, start = '', end = ''] = match

  if (start === '' && end === '') {
    return 'unsatisfiable'
  }

  const startByte = start === '' ? Math.max(0, size - Number(end)) : Number(start)
  const endByte = start === '' || end === '' ? size - 1 : Math.min(Number(end), size - 1)

  if (startByte >= size || startByte > endByte) {
    return 'unsatisfiable'
  }

  return { endByte, startByte }
}
