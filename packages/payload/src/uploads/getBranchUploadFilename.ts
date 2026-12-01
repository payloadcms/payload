import { createHash } from 'node:crypto'

import { getFileExtension } from './getFileTypeIdentity.js'

const maximumFilesystemFilenameByteLength = 255
// `getSafeFileName` can add a numeric suffix. Reserve `-` plus 11 digits for that step.
const deduplicationSuffixByteReserve = 12

/** Adds a stable branch suffix without exceeding the common filesystem filename byte limit. */
export const getBranchUploadFilename = ({
  branch,
  filename,
}: {
  branch: string
  filename: string
}): string => {
  const maximumInitialFilenameByteLength =
    maximumFilesystemFilenameByteLength - deduplicationSuffixByteReserve
  const ext = getFileExtension(filename)
  let extension = ext ? `.${ext}` : ''
  const name = extension ? filename.slice(0, -extension.length) : filename
  // Names may contain path separators and other characters unsafe in filenames.
  const filenameBranch = encodeURIComponent(branch)
  const escapedBranch = filenameBranch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const unscopedName = name.replace(new RegExp(`-${escapedBranch}(?:-\\d+)?$`), '')
  const branchHash = createHash('sha256').update(branch).digest('hex').slice(0, 12)
  const minimumBranchSuffix = `-${branchHash}`
  const maximumExtensionByteLength =
    maximumInitialFilenameByteLength - Buffer.byteLength(minimumBranchSuffix) - 1

  extension = truncateUtf8ByByteLength({
    maximumByteLength: maximumExtensionByteLength,
    value: extension,
  })

  const maximumBranchSuffixByteLength =
    maximumInitialFilenameByteLength - Buffer.byteLength(extension) - 1
  let branchSuffix = `-${filenameBranch}`

  if (Buffer.byteLength(branchSuffix) > maximumBranchSuffixByteLength) {
    const maximumBranchPrefixByteLength =
      maximumBranchSuffixByteLength - Buffer.byteLength(minimumBranchSuffix) - 1
    const branchPrefix = truncateUtf8ByByteLength({
      maximumByteLength: maximumBranchPrefixByteLength,
      value: filenameBranch,
    })

    branchSuffix = branchPrefix ? `-${branchPrefix}${minimumBranchSuffix}` : minimumBranchSuffix
  }

  const maximumNameByteLength =
    maximumInitialFilenameByteLength -
    Buffer.byteLength(branchSuffix) -
    Buffer.byteLength(extension)
  const truncatedName = truncateUtf8ByByteLength({
    maximumByteLength: maximumNameByteLength,
    value: unscopedName,
  })

  return `${truncatedName}${branchSuffix}${extension}`
}

const truncateUtf8ByByteLength = ({
  maximumByteLength,
  value,
}: {
  maximumByteLength: number
  value: string
}): string => {
  let byteLength = 0
  let result = ''

  for (const character of value) {
    const characterByteLength = Buffer.byteLength(character)

    if (byteLength + characterByteLength > maximumByteLength) {
      break
    }

    byteLength += characterByteLength
    result += character
  }

  return result
}

