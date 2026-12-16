import type { DocumentSubViewTypes, ViewTypes } from 'payload'

export function getDocumentViewInfo({
  referencesEnabled,
  segments,
}: {
  referencesEnabled?: boolean
  segments: string[]
}): {
  documentSubViewType?: DocumentSubViewTypes
  viewType: ViewTypes
} {
  const [tabSegment, versionSegment] = segments

  if (versionSegment) {
    if (tabSegment === 'versions') {
      return {
        documentSubViewType: 'version',
        viewType: 'version',
      }
    }
  } else {
    if (tabSegment === 'versions') {
      return {
        documentSubViewType: 'versions',
        viewType: 'document',
      }
    } else if (referencesEnabled && tabSegment === 'references') {
      return { documentSubViewType: 'references', viewType: 'document' }
    } else if (tabSegment === 'api') {
      return {
        documentSubViewType: 'api',
        viewType: 'document',
      }
    }
  }

  return {
    documentSubViewType: 'default',
    viewType: 'document',
  }
}
