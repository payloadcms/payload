'use client'
import { Button, CopyIcon, useDocumentInfo } from '@payloadcms/ui'
import React from 'react'

export const ToolbarAction: React.FC = () => {
  const { data } = useDocumentInfo()

  return (
    <Button
      aria-label="Custom toolbar action"
      buttonStyle="ghost"
      // Exposes the file URL so the e2e test can check that `useDocumentInfo` provides it.
      extraButtonProps={{ 'data-file-url': data?.url }}
      icon={<CopyIcon size={24} />}
      margin={false}
      round={false}
      tooltip="Custom toolbar action"
    />
  )
}
