import { useRef, useState } from 'react'
import { IconDots, IconPencil, IconTrash } from '@/components/icons/tabler'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { DeleteMessageDialog } from './dialogs/DeleteMessageDialog'

export function MessageMoreMenu({
  onEdit,
  onDelete,
}: {
  onEdit?: () => void
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  const trigger = useRef<HTMLButtonElement>(null)
  const editing = useRef(false)
  const [confirming, setConfirming] = useState(false)
  const label = t('chat:moreMessageActions')
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            title={label}
          >
            <IconDots />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align={onEdit ? 'start' : 'end'}
          className="chat-action-menu"
          onCloseAutoFocus={(event) => {
            // Mount the editor after the menu releases its focus trap.
            if (editing.current) {
              event.preventDefault()
              editing.current = false
              onEdit?.()
            } else if (confirming) {
              event.preventDefault()
            }
          }}
        >
          {onEdit && (
            <DropdownMenuItem
              onSelect={() => {
                editing.current = true
              }}
            >
              <IconPencil />
              {t('common:editMessage')}
            </DropdownMenuItem>
          )}
          {onDelete && (
            <DropdownMenuItem
              variant="destructive"
              aria-haspopup="dialog"
              onSelect={() => setConfirming(true)}
            >
              <IconTrash />
              {t('common:deleteMessage')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {onDelete && (
        <DeleteMessageDialog
          open={confirming}
          onOpenChange={setConfirming}
          onDelete={onDelete}
          onClose={() => trigger.current?.focus()}
        />
      )}
    </>
  )
}
