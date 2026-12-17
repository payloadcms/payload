'use client'

import React, { useEffect, useState } from 'react'

import type { Props as ButtonProps } from '../../Button/types.js'
import type { TreePosition, TreeRowVariant } from '../types.js'

import { ChevronIcon } from '../../../icons/Chevron/index.js'
import { SpinnerIcon } from '../../../icons/Spinner/index.js'
import { Button } from '../../Button/index.js'
import { TreeConnectors } from '../TreeConnectors/index.js'
import './index.css'

export type TreeRowToggleProps = {
  extraButtonProps: Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-disabled'>
} & Pick<ButtonProps, 'aria-expanded' | 'aria-label' | 'icon' | 'onClick' | 'type'>

function DefaultToggle(props: TreeRowToggleProps) {
  return (
    <Button {...props} buttonStyle="ghost" className="tree-row__default-toggle" margin={false} />
  )
}

type Props = {
  children: React.ReactNode
  className?: string
  hideConnectors?: boolean
  isExpanded?: boolean
  isPending?: boolean
  onToggle?: () => void
  parentDescription?: string
  /** Receives props that can be spread directly onto Payload's Button. */
  renderToggle?: (props: TreeRowToggleProps) => React.ReactNode
  variant?: TreeRowVariant
} & (
  | { depth: number; layout: 'floating'; position?: never }
  | { depth?: never; layout?: 'connected'; position: TreePosition }
) &
  ({ hasChildren: boolean; toggleLabel: string } | { hasChildren?: false; toggleLabel?: never })

export function TreeRow({
  children,
  className,
  depth,
  hasChildren = false,
  hideConnectors = false,
  isExpanded = false,
  isPending = false,
  layout,
  onToggle,
  parentDescription,
  position,
  renderToggle,
  toggleLabel,
  variant = 'default',
}: Props) {
  const toggleProps: TreeRowToggleProps = {
    type: 'button',
    'aria-expanded': isExpanded,
    'aria-label': toggleLabel,
    extraButtonProps: { 'aria-disabled': !onToggle || undefined },
    icon: (
      <span aria-hidden="true" className="tree-row__toggle-icon">
        {isExpanded && isPending ? (
          <PendingToggleIcon />
        ) : (
          <ChevronIcon direction={isExpanded ? 'down' : 'right'} size={16} />
        )}
      </span>
    ),
    onClick: onToggle,
  }

  return (
    <div
      aria-busy={isPending}
      className={['tree-row', className].filter(Boolean).join(' ')}
      data-layout={layout ?? 'connected'}
      data-variant={variant}
      style={
        {
          '--tree-indent-level': layout === 'floating' ? depth : position.indent,
        } as React.CSSProperties
      }
    >
      {layout !== 'floating' && !hideConnectors && (
        <TreeConnectors
          hasChildren={hasChildren}
          isExpanded={isExpanded}
          position={position}
          variant={variant}
        />
      )}
      <span
        aria-hidden={!hasChildren || undefined}
        className="tree-row__toggle-slot"
        data-leaf={!hasChildren || undefined}
      >
        {hasChildren &&
          (renderToggle ? renderToggle(toggleProps) : <DefaultToggle {...toggleProps} />)}
      </span>
      {parentDescription !== undefined && <span className="sr-only">{parentDescription}</span>}
      {children}
    </div>
  )
}

function PendingToggleIcon() {
  const [hasLoadingDelay, setHasLoadingDelay] = useState(false)

  useEffect(() => {
    const timeout = setTimeout(() => setHasLoadingDelay(true), 200)
    return () => clearTimeout(timeout)
  }, [])

  return hasLoadingDelay ? <SpinnerIcon size="sm" /> : <ChevronIcon direction="down" size={16} />
}
