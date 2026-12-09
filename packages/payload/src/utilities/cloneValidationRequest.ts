import type { RequestContext, User } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

const sharedValidationRequestProperties = new Set([
  'i18n',
  'payload',
  'server',
  'signal',
  't',
  'transactionID',
])

export function cloneValidationContext({
  context,
}: {
  context: RequestContext | undefined
}): RequestContext | undefined {
  return cloneValidationValue(context)
}

export function cloneValidationData<TData>({
  data,
  deferPropertyCopies = false,
}: {
  data: TData
  deferPropertyCopies?: boolean
}): TData {
  return cloneValidationValue(data, undefined, deferPropertyCopies)
}

export function cloneValidationRequest({
  deferPropertyCopies = false,
  request,
}: {
  /** Merge access and validation callbacks only copy mutable request properties that they use. */
  deferPropertyCopies?: boolean
  request: Partial<PayloadRequest> | undefined
}): Partial<PayloadRequest> {
  if (!request) {
    return {}
  }

  const fetchClone =
    typeof Request !== 'undefined' && request instanceof Request
      ? tryCloneFetchRequest({ request })
      : undefined
  const clonedRequest: Partial<PayloadRequest> = fetchClone ?? {}
  const keys = new Set(Object.keys(request))

  // A request proxy can set these properties without adding an own key to its target.
  for (const key of [
    'branch',
    'fallbackLocale',
    'file',
    'files',
    'locale',
    'operation',
    'transactionID',
    'user',
  ]) {
    if (key in request) {
      keys.add(key)
    }
  }
  for (const key of ['context', 'query', 'routeParams']) {
    keys.add(key)
  }
  if (!fetchClone) {
    for (const key of ['headers', 'method', 'signal', 'url']) {
      keys.add(key)
    }
  }
  keys.delete('payloadDataLoader')

  for (const key of keys) {
    const copy = () => {
      if (key === 'file') {
        return cloneValidationFile(request.file)
      }
      if (key === 'files') {
        return cloneValidationFiles(request.files)
      }
      if (key === 'json' && request.json) {
        // The REST parser's replacement json() returns its cached input object.
        const readJSON = request.json
        return async function (this: Partial<PayloadRequest>) {
          return cloneValidationValue(await readJSON.call(this))
        }
      }
      const value = request[key as keyof PayloadRequest]
      if (key === 'context' || key === 'query' || key === 'routeParams') {
        return cloneValidationValue(value ?? {}, undefined, deferPropertyCopies)
      }
      return sharedValidationRequestProperties.has(key)
        ? value
        : cloneValidationValue(value, undefined, deferPropertyCopies && key === 'data')
    }
    if (deferPropertyCopies && !sharedValidationRequestProperties.has(key)) {
      deferPropertyCopy({ copy, key, target: clonedRequest })
    } else {
      Object.defineProperty(clonedRequest, key, {
        configurable: true,
        enumerable: true,
        value: copy(),
        writable: true,
      })
    }
  }

  return clonedRequest
}

export function cloneValidationUser({
  user,
}: {
  user: null | undefined | User
}): null | undefined | User {
  return cloneValidationValue(user)
}

function deferPropertyCopy({
  copy,
  key,
  target,
}: {
  copy: () => unknown
  key: PropertyKey
  target: object
}) {
  const set = (value: unknown) => {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    })
    return value
  }
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    get: () => set(copy()),
    set,
  })
}

function tryCloneFetchRequest({ request }: { request: Request }): Request | undefined {
  try {
    if (!request.bodyUsed && !request.body?.locked) {
      return request.clone()
    }
  } catch (error) {
    // Fetch rejects a consumed or locked body, including a lazy adapter rebuilding a disturbed stream.
    if (!(error instanceof TypeError)) {
      throw error
    }
  }
}

function cloneValidationFile(file: PayloadRequest['file']): PayloadRequest['file'] {
  if (!file) {
    return file
  }

  const { data, ...metadata } = file

  return {
    ...cloneValidationValue(metadata),
    data,
  }
}

function cloneValidationFiles(files: PayloadRequest['files']): PayloadRequest['files'] {
  if (!files) {
    return files
  }

  return Object.fromEntries(
    Object.entries(files).map(([fieldName, fileOrFiles]) => [
      fieldName,
      Array.isArray(fileOrFiles)
        ? fileOrFiles.map((file) => cloneValidationFile(file)!)
        : cloneValidationFile(fileOrFiles)!,
    ]),
  )
}

function cloneValidationValue<T>(
  value: T,
  cache = new WeakMap<object, unknown>(),
  deferProperties = false,
): T {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) {
    return value
  }

  if (typeof value === 'function' || value instanceof Promise) {
    return value
  }

  const objectValue = value as object
  const cachedValue = cache.get(objectValue)

  if (cachedValue) {
    return cachedValue as T
  }

  if (value instanceof Headers) {
    return new Headers(value) as T
  }

  if (value instanceof URLSearchParams) {
    return new URLSearchParams(value) as T
  }

  if (value instanceof URL) {
    return new URL(value) as T
  }

  if (value instanceof Date) {
    return new Date(value) as T
  }

  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags) as T
  }

  if (value instanceof ArrayBuffer) {
    return value.slice(0) as T
  }

  if (ArrayBuffer.isView(value)) {
    if (Buffer.isBuffer(value)) {
      return Buffer.from(value) as T
    }

    if (value instanceof DataView) {
      return new DataView(value.buffer.slice(0), value.byteOffset, value.byteLength) as T
    }

    return new (value.constructor as new (input: typeof value) => typeof value)(value)
  }

  if (value instanceof Map) {
    const clonedMap = new Map()
    cache.set(objectValue, clonedMap)
    for (const [key, mapValue] of value) {
      clonedMap.set(cloneValidationValue(key, cache), cloneValidationValue(mapValue, cache))
    }
    return clonedMap as T
  }

  if (value instanceof Set) {
    const clonedSet = new Set()
    cache.set(objectValue, clonedSet)
    for (const setValue of value) {
      clonedSet.add(cloneValidationValue(setValue, cache))
    }
    return clonedSet as T
  }

  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    return value
  }

  const prototype = Object.getPrototypeOf(value)

  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    return value
  }

  const clonedValue: Record<PropertyKey, unknown> | unknown[] = Array.isArray(value)
    ? []
    : Object.create(prototype)
  cache.set(objectValue, clonedValue)

  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)

    if (descriptor?.enumerable) {
      const copy = () =>
        cloneValidationValue((value as Record<PropertyKey, unknown>)[key], cache, deferProperties)
      if (deferProperties && !Array.isArray(value)) {
        deferPropertyCopy({ copy, key, target: clonedValue })
      } else {
        ;(clonedValue as Record<PropertyKey, unknown>)[key] = copy()
      }
    }
  }

  return clonedValue as T
}
