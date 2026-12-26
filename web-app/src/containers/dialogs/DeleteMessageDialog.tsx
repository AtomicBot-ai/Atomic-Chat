import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

interface DeleteMessageDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onDelete: () => void
  onClose: () => void
}

export function DeleteMessageDialog({
  open,
  onOpenChange,
  onDelete,
  onClose,
}: DeleteMessageDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClose()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('common:deleteMessage')}</DialogTitle>
          <DialogDescription>
            {t('chat:confirmMessageDeletion')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" size="sm">
              {t('common:cancel')}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            size="sm"
            aria-label={t('common:deleteMessage')}
            onClick={() => {
              onOpenChange(false)
              onDelete()
            }}
          >
            {t('common:delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
