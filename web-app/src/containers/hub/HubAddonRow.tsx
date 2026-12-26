import type { ReactNode } from 'react'
import { bytesUnit, formatBytes } from '@/lib/downloadFormat'
import { HuggingFaceRepoLink } from './HuggingFaceRepoLink'

export function HubAddonRow({
  icon,
  name,
  details,
  size,
  repo,
  children,
}: {
  icon: ReactNode
  name: string
  details: ReactNode
  size: number
  repo?: string
  children: ReactNode
}) {
  return (
    <li className="hub-addon-row">
      <div className="hub-addon-identity">
        <span className="hub-addon-icon" aria-hidden="true">
          {icon}
        </span>
        <div className="min-w-0">
          <div className="hub-addon-title" title={name}>
            {name}
          </div>
          <div className="hub-addon-details">{details}</div>
        </div>
      </div>
      <span className="hub-addon-size">
        {formatBytes(size)} {bytesUnit(size)}
      </span>
      <div className="hub-addon-actions">
        {repo && <HuggingFaceRepoLink repo={repo} compact />}
        {children}
      </div>
    </li>
  )
}
