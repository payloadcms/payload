import { fileTypeFromFile } from 'file-type'
import fs from 'fs/promises'
import path from 'path'

import type { PayloadRequest } from '../types/index.js'

import { audioMimeForAudioOnlyContainer } from './audioOnlyContainer.js'

const mimeTypeEstimate: Record<string, string> = {
  svg: 'image/svg+xml',
}

export const getFileByPath = async (filePath: string): Promise<PayloadRequest['file']> => {
  if (typeof filePath !== 'string') {
    return undefined
  }

  const name = path.basename(filePath)
  const ext = path.extname(filePath).slice(1)

  const [data, stat, type] = await Promise.all([
    fs.readFile(filePath),
    fs.stat(filePath),
    fileTypeFromFile(filePath),
  ])

  let mimetype = type?.mime || mimeTypeEstimate[ext]!
  if (type) {
    const audioType = await audioMimeForAudioOnlyContainer({
      data,
      detectedExt: type.ext,
      detectedMime: type.mime,
      size: stat.size,
    })
    if (audioType) {
      mimetype = audioType.mime
    }
  }

  return {
    name,
    data,
    mimetype,
    size: stat.size,
  }
}
