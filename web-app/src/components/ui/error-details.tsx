import { ChevronRight } from '@/components/icons/setup'

export function ErrorDetails({ label, text }: { label: string; text: string }) {
  return (
    <details className="group pt-1.5">
      <summary className="inline-flex w-fit cursor-pointer list-none items-center gap-1 rounded-md py-0.5 text-xs text-muted-foreground outline-offset-2 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 group-open:rotate-90"
        />
        {label}
      </summary>
      <pre className="mt-1.5 max-h-44 overflow-auto rounded-xl bg-foreground/5 px-3 py-2 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-muted-foreground">
        {text}
      </pre>
    </details>
  )
}
