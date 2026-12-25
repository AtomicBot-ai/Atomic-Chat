import { useEffect, type ReactNode } from 'react'
import HeaderPage from '@/containers/HeaderPage'
import { useChatMode, type ChatMode } from '@/lib/pi/navigation'

export default function ConversationHeader({
  children,
  mode,
  threadId,
}: {
  children?: ReactNode
  threadId?: string
  mode: ChatMode
}) {
  useEffect(() => {
    useChatMode.getState().select(mode, threadId)
  }, [mode, threadId])
  return <HeaderPage>{children}</HeaderPage>
}
