import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

interface LlamacppDflashUnsupportedDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  modelId: string
  targets: { label: string; repo: string }[]
}

export function LlamacppDflashUnsupportedDialog({
  open,
  onOpenChange,
  modelId,
  targets,
}: LlamacppDflashUnsupportedDialogProps) {
  const { t } = useTranslation()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-bold">
            {t('settings:llamacppDflashUnsupportedTitle', {
              defaultValue: "DFlash isn't available for this model",
            })}
          </DialogTitle>
          <DialogDescription className="break-words">
            {targets.length === 0 ? modelId : t('settings:llamacppDflashUnsupportedDescPrefix', {
              defaultValue: 'No matching draft is registered for {{modelId}}. Available DFlash targets include ',
              modelId,
            })}
            {targets.map(({ label, repo }, index) => (
              <span key={repo}>
                {index > 0 && ', '}
                <a
                  href={'https://huggingface.co/' + repo}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline underline-offset-2"
                >
                  {label}
                </a>
              </span>
            ))}
            {targets.length > 0 && t('settings:llamacppDflashUnsupportedDescSuffix', {
              defaultValue: '. Load one of these to enable DFlash speculative decoding.',
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button
            size="sm"
            onClick={() => onOpenChange(false)}
            className="w-full sm:w-auto"
          >
            {t('common:ok', { defaultValue: 'OK' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
