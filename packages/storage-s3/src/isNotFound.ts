/** True when an S3 SDK error says the object does not exist. */
export const isNotFound = ({ err }: { err: unknown }): boolean => {
  if (typeof err !== 'object' || err === null) {
    return false
  }

  const { name, $metadata, httpStatusCode } = err as {
    $metadata?: { httpStatusCode?: number }
    httpStatusCode?: number
    name?: unknown
  }

  return (
    name === 'NoSuchKey' ||
    name === 'NotFound' ||
    httpStatusCode === 404 ||
    $metadata?.httpStatusCode === 404
  )
}
