import { useState } from 'react'
import * as registered from '@/components/icons'
import * as icons from 'iconoir-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { withIconoir } from '@/components/icons/iconoir'

const catalog = Object.entries(icons)
  .filter(
    ([name]) => /^[A-Z][A-Za-z0-9]*$/.test(name) && name !== 'IconoirProvider'
  )
  .map(([name, glyph]) => {
    const existing = Object.prototype.hasOwnProperty.call(registered, name)
      ? registered[name as keyof typeof registered]
      : undefined
    return {
      name,
      Icon:
        existing ||
        withIconoir(glyph as typeof icons.Calendar, name, {
          filled: name.endsWith('Solid'),
        }),
      usage: existing
        ? 'import { ' + name + " } from '@/components/icons'"
        : 'import { ' + name + " } from 'iconoir-react'",
    }
  })

export function IconCatalog() {
  const [query, search] = useState('')
  const [count, show] = useState(30)
  const [snippet, select] = useState('')
  const [copied, mark] = useState(false)
  const matches = catalog.filter(({ name }) =>
    name.toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <section className="ds-icons" id="icons">
      <div className="ds-between">
        <h2>Iconoir</h2>
        <output>{matches.length} icons</output>
      </div>
      <Input
        className="border-0 bg-muted shadow-none"
        value={query}
        aria-label="Find an icon"
        placeholder="Search icons by name"
        onChange={(event) => {
          search(event.target.value)
          show(30)
          select('')
        }}
      />
      {snippet && (
        <div className="ds-between">
          <code>{snippet}</code>
          <Button
            size="sm"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(snippet)
                mark(true)
              } catch {
                mark(false)
              }
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      )}
      <div className="ds-glyphs">
        {matches.slice(0, count).map(({ name, Icon, usage }) => (
          <button
            key={name}
            title={name}
            aria-pressed={snippet === usage}
            onClick={() => {
              select(usage)
              mark(false)
            }}
          >
            <Icon size={24} />
            <span>{name}</span>
          </button>
        ))}
      </div>
      {count < matches.length && (
        <Button variant="secondary" onClick={() => show((n) => n + 60)}>
          Show more
        </Button>
      )}
      {!matches.length && <p>No matching icons</p>}
    </section>
  )
}
