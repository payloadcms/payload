import type { PayloadRequest } from '../types/index.js'

import { describe, expect, it } from 'vitest'

import { cloneValidationRequest } from './cloneValidationRequest.js'

describe('cloneValidationRequest', () => {
  it('should preserve a readable Fetch request without consuming the original body', async () => {
    const req = new Request('https://example.com/api/posts', { method: 'POST', body: 'readable' })
    const clonedReq = cloneValidationRequest({ request: req })

    expect(await clonedReq.text!()).toBe('readable')
    expect(req.bodyUsed).toBe(false)
  })

  it('should preserve a readable Fetch body when parsed data is present', async () => {
    const req = Object.assign(
      new Request('https://example.com/api/posts', { body: 'original body', method: 'POST' }),
      { data: { title: 'Parsed separately' } },
    )
    const clonedReq = cloneValidationRequest({ request: req })

    expect(await clonedReq.text!()).toBe('original body')
    expect(req.bodyUsed).toBe(false)
    expect(clonedReq.data).toEqual(req.data)
    expect(clonedReq.data).not.toBe(req.data)
  })

  it('should run a custom JSON reader against the validation request body', async () => {
    const req = new Request('https://example.com/api/posts', {
      body: JSON.stringify({ title: 'Readable' }),
      method: 'POST',
    })
    req.json = function () {
      return Request.prototype.json.call(this)
    }
    const clonedReq = cloneValidationRequest({ request: req })

    expect(await clonedReq.json!()).toEqual({ title: 'Readable' })
    expect(clonedReq.bodyUsed).toBe(true)
    expect(req.bodyUsed).toBe(false)
  })

  it('should preserve metadata and parsed data when a Fetch body is locked', () => {
    const req = Object.assign(
      new Request('https://example.com/api/posts', { body: 'locked', method: 'POST' }),
      { data: { title: 'Parsed' } },
    )
    const reader = req.body!.getReader()

    try {
      const clonedReq = cloneValidationRequest({ request: req })

      expect(clonedReq).toMatchObject({ data: { title: 'Parsed' }, method: 'POST', url: req.url })
      expect(req.bodyUsed).toBe(false)
    } finally {
      reader.releaseLock()
    }
  })

  it('should clone parsed request data without accessing lazy Fetch body state', async () => {
    const req = Object.assign(
      new Request('https://example.com/api/posts', {
        body: JSON.stringify({ title: 'Parsed' }),
        method: 'POST',
      }),
      { context: { nested: { value: 'original' } }, data: { title: 'Parsed' } },
    )

    await req.text()
    Object.defineProperty(req, 'bodyUsed', {
      get() {
        throw new TypeError('Response body object should not be disturbed or locked')
      },
    })

    const clonedReq = cloneValidationRequest({ request: req })

    expect(clonedReq).toMatchObject({ data: { title: 'Parsed' }, method: 'POST', url: req.url })
    expect(clonedReq.data).not.toBe(req.data)
    expect(clonedReq.context).not.toBe(req.context)
  })

  it('should isolate file metadata without copying file buffers', () => {
    const fileBuffer = Buffer.from('validation upload')
    const req = {
      file: {
        data: fileBuffer,
        mimetype: 'text/plain',
        name: 'original.txt',
        size: fileBuffer.byteLength,
      },
      files: {
        attachment: [
          {
            data: fileBuffer,
            mimetype: 'text/plain',
            name: 'attachment.txt',
            size: fileBuffer.byteLength,
          },
        ],
      },
    } satisfies Partial<PayloadRequest>

    const clonedReq = cloneValidationRequest({ request: req })

    expect(clonedReq.file).not.toBe(req.file)
    expect(clonedReq.file?.data).toBe(fileBuffer)
    expect(clonedReq.files?.attachment).not.toBe(req.files.attachment)
    expect(clonedReq.files?.attachment[0]).not.toBe(req.files.attachment[0])
    expect(clonedReq.files?.attachment[0]?.data).toBe(fileBuffer)

    clonedReq.file!.name = 'changed.txt'
    clonedReq.files!.attachment[0]!.name = 'changed-attachment.txt'

    expect(req.file.name).toBe('original.txt')
    expect(req.files.attachment[0]!.name).toBe('attachment.txt')
  })
})
