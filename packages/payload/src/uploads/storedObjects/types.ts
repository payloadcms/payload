import type { PayloadRequest } from '../../types/index.js'

/** A byte range in a stored object. `endByte` is exclusive. */
export type StoredObjectRange = { endByte: number; startByte: number }

/** What a storage provider knows about a stored object without reading its bytes. */
export type StoredObjectHead = {
  mimeType?: string
  /** Changes when the object's bytes change, for example an ETag or a GCS generation. */
  objectVersion?: string
  sizeInBytes: number
}

/** One byte range of a stored object. */
export type StoredObjectRead = {
  /** The version the provider read, when it reports one. */
  objectVersion?: string
  /** Exactly the bytes of the requested range. */
  stream: ReadableStream<Uint8Array>
}

/**
 * Reads stored upload objects by storage key, without the HTTP file handlers. Core calls
 * `getObject` only with a non-empty range inside the size that `headObject` returned.
 */
export type StoredObjectReader = {
  /**
   * Reads one exact byte range. With `objectVersion`, fail when the object no longer has that
   * version, where the provider supports a conditional read.
   */
  getObject: (args: {
    key: string
    objectVersion?: string
    range: StoredObjectRange
    req: PayloadRequest
    signal?: AbortSignal
  }) => Promise<StoredObjectRead>
  /** `null` when no object has this key. Throw for any other failure. */
  headObject: (args: { key: string; req: PayloadRequest }) => Promise<null | StoredObjectHead>
}
