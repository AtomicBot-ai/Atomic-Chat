import './atomic-controls.css'
import { ContextMenu } from 'radix-ui'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { useMenuMotion } from './use-menu-motion'

export function ContextMenuContent({
  ref,
  className,
  ...props
}: ComponentProps<typeof ContextMenu.Content>) {
  const contentRef = useMenuMotion(ref)
  return (
    <ContextMenu.Content
      ref={contentRef}
      data-slot="context-menu-content"
      className={cn('atomic-menu-surface atomic-menu-motion', className)}
      {...props}
    />
  )
}
