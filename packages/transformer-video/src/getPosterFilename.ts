/**
 * Gives the poster's file name: the video's name with the image extension, for example
 * `clip.mp4` -> `clip.jpg`. Runs on any host, so it does not use Node's `path`.
 */
export function getPosterFilename({
  extension,
  filename,
}: {
  extension: string
  filename: string
}): string {
  const lastDot = filename.lastIndexOf('.')
  const name = lastDot > 0 ? filename.slice(0, lastDot) : filename

  return `${name}.${extension}`
}
