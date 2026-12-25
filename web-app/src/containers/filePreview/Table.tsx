import { useMemo, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { CopyButton } from '../CopyButton'
import type { Sheet } from './data'

export function Pager({
  page,
  count,
  onPage,
  children,
}: {
  page: number
  count: number
  onPage: (i: number) => void
  children?: ReactNode
}) {
  const { t } = useTranslation('common')
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-1 border-b bg-muted/30 px-2 py-1 text-xs tabular-nums">
      {children}
      <Button
        className="ml-auto"
        variant="ghost"
        size="icon-xs"
        aria-label={t('back')}
        disabled={!page}
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeft />
      </Button>
      <span className="shrink-0">
        {page + 1} / {count}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t('next')}
        disabled={page + 1 >= count}
        onClick={() => onPage(page + 1)}
      >
        <ChevronRight />
      </Button>
    </div>
  )
}

export function Workbook({ sheets }: { sheets: Sheet[] }) {
  const [index, setIndex] = useState(0)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 gap-1 overflow-x-auto border-b p-1">
        {sheets.map(({ name }, i) => (
          <Button
            key={i}
            size="sm"
            variant={index === i ? 'secondary' : 'ghost'}
            aria-pressed={i === index}
            onClick={() => setIndex(i)}
          >
            <span className="max-w-48 truncate">{name}</span>
          </Button>
        ))}
      </div>
      <DataTable
        key={index}
        rows={sheets[index].rows}
        start={sheets[index].start}
        header={false}
      />
    </div>
  )
}

function columnLabel(index: number): string {
  return (
    (index >= 26 ? columnLabel(Math.floor(index / 26) - 1) : '') +
    String.fromCharCode(65 + (index % 26))
  )
}

export function DataTable({
  rows,
  header = true,
  start = [0, 0],
}: {
  rows: string[][]
  header?: boolean
  start?: [number, number]
}) {
  const { t } = useTranslation('common')
  const [sort, setSort] = useState<{ column: number; desc: boolean }>()
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<[number, number]>()
  const width = useMemo(
    () => rows.reduce((n, r) => Math.max(n, r.length), 0),
    [rows]
  )
  const data = useMemo(() => {
    const ordered = rows.map((row, i) => ({ row, i })).slice(header ? 1 : 0)
    if (sort) {
      const collator = new Intl.Collator(undefined, {
        numeric: true,
        sensitivity: 'base',
      })
      ordered.sort((a, b) => {
        const x = a.row[sort.column] ?? '',
          y = b.row[sort.column] ?? ''
        const diff =
          x.trim() && y.trim() && Number.isFinite(+x) && Number.isFinite(+y)
            ? +x - +y
            : collator.compare(x, y)
        return sort.desc ? -diff : diff
      })
    }
    return ordered
  }, [rows, header, sort])
  const size = Math.max(1, Math.min(100, Math.floor(3500 / width)))
  const pages = Math.max(1, Math.ceil(data.length / size))
  if (!width) return <p className="p-4 text-muted-foreground">∅</p>
  const columns = Array.from({ length: width }, (_, i) => i)
  const value = selected && (rows[selected[0]][selected[1]] ?? '')
  return (
    <div className="flex min-h-0 flex-1 flex-col text-xs">
      <Pager page={page} count={pages} onPage={setPage}>
        <span className="min-w-0 truncate text-muted-foreground">
          {data.length} × {width}
        </span>
      </Pager>
      <div key={page} className="min-h-0 flex-1 overflow-auto select-text">
        <table className="w-full border-separate border-spacing-0 text-left">
          <thead className="sticky top-0 z-10 bg-background">
            <tr>
              <th className="border-r border-b px-2 text-muted-foreground">
                #
              </th>
              {columns.map((col) => {
                const active = sort?.column === col
                const Icon = active
                  ? sort.desc
                    ? ArrowDown
                    : ArrowUp
                  : ArrowUpDown
                const title =
                  (header && rows[0][col]) || columnLabel(col + start[1])
                return (
                  <th
                    key={col}
                    className="border-r border-b bg-muted/50"
                    aria-sort={
                      active ? (sort.desc ? 'descending' : 'ascending') : 'none'
                    }
                  >
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 hover:bg-muted"
                      title={title}
                      onClick={() => {
                        setSort(
                          active && sort.desc
                            ? undefined
                            : { column: col, desc: active }
                        )
                        setPage(0)
                      }}
                    >
                      <span className="max-w-64 truncate">{title}</span>
                      <Icon className="ml-auto size-3 shrink-0 text-muted-foreground" />
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {data.slice(page * size, (page + 1) * size).map(({ row, i }) => (
              <tr key={i} className="even:bg-muted/20 hover:bg-muted/50">
                <th className="border-r border-b px-2 text-right font-normal text-muted-foreground tabular-nums">
                  {header ? i : i + start[0] + 1}
                </th>
                {columns.map((col) => (
                  <td key={col} className="border-r border-b">
                    <button
                      type="button"
                      className="block h-8 w-full max-w-80 min-w-16 truncate px-3 text-left select-text aria-pressed:bg-primary/10"
                      aria-pressed={selected?.[0] === i && selected[1] === col}
                      title={row[col]}
                      onClick={() => setSelected([i, col])}
                    >
                      {row[col]}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selected && (
        <div className="flex items-center gap-2 border-t px-3 py-1">
          <span className="text-muted-foreground">
            {columnLabel(selected[1] + start[1])}
            {selected[0] + start[0] + 1}
          </span>
          <span className="max-h-24 min-w-0 flex-1 overflow-auto whitespace-pre-wrap wrap-anywhere select-text">
            {value}
          </span>
          <CopyButton text={value ?? ''} ariaLabel={t('copy')} />
        </div>
      )}
    </div>
  )
}
