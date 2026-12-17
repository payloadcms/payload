/**
 * Reads at most `maxBytes` from the response body, then cancels the reader - so a handler that
 * ignores the range hint and starts streaming the whole file is still cut short on our end.
 */
export const readBoundedPrefix = async ({
  maxBytes,
  response,
}: {
  maxBytes: number
  response: Response
}): Promise<Buffer> => {
  if (!response.body) {
    return Buffer.alloc(0)
  }

  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read()
      if (done || !value) {
        break
      }

      const remaining = maxBytes - total
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value
      chunks.push(Buffer.from(chunk))
      total += chunk.byteLength
    }
  } finally {
    await reader.cancel().catch(() => {})
  }

  return Buffer.concat(chunks, total)
}
