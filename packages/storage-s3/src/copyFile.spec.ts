import { S3 } from '@aws-sdk/client-s3'
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'

import { copyS3File } from './copyFile.js'

type StubRequest = {
  headers: Record<string, string>
  method: string
  path: string
}

type StubResponse = {
  body?: string
  headers?: Record<string, string>
  statusCode: number
}

const notImplemented: StubResponse = {
  body: '<?xml version="1.0" encoding="UTF-8"?><Error><Code>NotImplemented</Code><Message>A header you provided implies functionality that is not implemented</Message></Error>',
  headers: { 'content-type': 'application/xml' },
  statusCode: 501,
}

const copied: StubResponse = {
  body: '<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>"copy"</ETag></CopyObjectResult>',
  headers: { 'content-type': 'application/xml' },
  statusCode: 200,
}

const found: StubResponse = {
  headers: { 'content-length': '10', etag: '"source"' },
  statusCode: 200,
}

/**
 * Runs the real S3 client against stubbed responses, so the SDK builds the requests and parses
 * the errors exactly as it would against a provider.
 */
const createClient = ({
  respond,
}: {
  respond: (request: StubRequest) => StubResponse
}): { client: S3; requests: StubRequest[] } => {
  const requests: StubRequest[] = []
  const client = new S3({
    credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
    forcePathStyle: true,
    maxAttempts: 1,
    region: 'us-east-1',
    requestHandler: {
      handle: (request: StubRequest) => {
        requests.push(request)
        const { body = '', headers = {}, statusCode } = respond(request)

        return Promise.resolve({ response: { body: Readable.from([body]), headers, statusCode } })
      },
    },
  })

  return { client, requests }
}

const isCopy = (request: StubRequest) =>
  request.method === 'PUT' && 'x-amz-copy-source' in request.headers

const isHead = (request: StubRequest, key: string) =>
  request.method === 'HEAD' && request.path === `/bucket/${key}`

describe('copyS3File', () => {
  it('should send If-None-Match on the copy when the provider supports it', async () => {
    const { client, requests } = createClient({
      respond: (request) => (isCopy(request) ? copied : found),
    })

    await copyS3File({ bucket: 'bucket', client, from: 'source.txt', to: 'destination.txt' })

    const copies = requests.filter(isCopy)
    expect(copies).toHaveLength(1)
    expect(copies[0]!.headers['if-none-match']).toBe('*')
  })

  it('should copy to a free destination when the provider rejects If-None-Match on copies', async () => {
    let hasCopied = false
    const { client, requests } = createClient({
      respond: (request) => {
        if (isCopy(request)) {
          if (request.headers['if-none-match']) {
            return notImplemented
          }
          hasCopied = true
          return copied
        }

        if (isHead(request, 'destination.txt') && !hasCopied) {
          return { statusCode: 404 }
        }

        return found
      },
    })

    await copyS3File({ bucket: 'bucket', client, from: 'source.txt', to: 'destination.txt' })

    const copies = requests.filter(isCopy)
    expect(copies).toHaveLength(2)
    expect(copies[1]!.headers['if-none-match']).toBeUndefined()
    expect(copies[1]!.headers['x-amz-copy-source-if-match']).toBe('"source"')
  })

  it('should not overwrite an occupied destination when the provider rejects If-None-Match on copies', async () => {
    const { client, requests } = createClient({
      respond: (request) => (isCopy(request) ? notImplemented : found),
    })

    await expect(
      copyS3File({ bucket: 'bucket', client, from: 'source.txt', to: 'destination.txt' }),
    ).rejects.toThrow('destination.txt')

    expect(requests.filter(isCopy)).toHaveLength(1)
    expect(requests.some((request) => request.method === 'DELETE')).toBe(false)
  })
})
