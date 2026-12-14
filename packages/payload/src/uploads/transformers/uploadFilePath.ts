import type { FileSource } from './types.js'

const uploadFilePath = Symbol.for('payload.uploadFilePath')
const fileSourceFile = Symbol.for('payload.fileSourceFile')

type FileWithUploadPath = {
  [uploadFilePath]?: string
} & File

type FileSourceWithFile = {
  [fileSourceFile]?: File
} & FileSource

/**
 * The temp file path of an upload, when the upload was written to a temp file. Sharp opens the
 * path directly, so a large upload is not read into memory.
 */
export function getUploadFilePath(file: File): string | undefined {
  return (file as FileWithUploadPath)[uploadFilePath]
}

export function setUploadFilePath(file: File, filePath: string): File {
  Object.defineProperty(file, uploadFilePath, { value: filePath })
  return file
}

/**
 * The `File` behind a source that `createFileSource` made, so a transformer in Payload's own
 * packages can open its temp path or share one buffer across calls. `undefined` for other
 * sources, such as a client upload read by byte ranges.
 */
export function getFileSourceFile({ source }: { source: FileSource }): File | undefined {
  return (source as FileSourceWithFile)[fileSourceFile]
}

/** Keeps the `File` on the source, hidden from its keys. */
export function setFileSourceFile<TSource extends FileSource>({
  file,
  source,
}: {
  file: File
  source: TSource
}): TSource {
  Object.defineProperty(source, fileSourceFile, { value: file })
  return source
}
