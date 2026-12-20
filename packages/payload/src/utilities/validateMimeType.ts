export const validateMimeType = (mimeType: string, allowedMimeTypes: string[]): boolean => {
  if (allowedMimeTypes.length === 0) {
    return true
  }

  return allowedMimeTypes.some(
    (allowedMimeType) =>
      allowedMimeType === '*/*' || mimeType.startsWith(allowedMimeType.replace('*', '')),
  )
}
