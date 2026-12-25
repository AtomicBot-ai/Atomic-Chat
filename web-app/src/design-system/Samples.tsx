import { useState } from 'react'
import {
  ChevronDown,
  Copy,
  Check,
  Plus,
  Settings,
  Folder,
  Search,
} from '@/components/icons/lucide'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { Checkbox } from '@/components/ui/checkbox'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Input } from '@/components/ui/input'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogContent,
  DialogTrigger,
  DialogClose,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from '@/components/ui/dropdown-menu'
import ReasoningEffortPanel from '@/containers/ReasoningEffortPanel'

function ToggleSample({ initial }: { initial: boolean }) {
  const [checked, change] = useState(initial)
  return (
    <label>
      <Switch checked={checked} onCheckedChange={change} />
      {checked ? 'On' : 'Off'}
    </label>
  )
}

export function Samples() {
  const [amount, adjust] = useState(40)
  const [query, search] = useState('')
  const [saved, save] = useState(false)
  const [showFiles, files] = useState(true)
  const [history, remember] = useState(false)
  return (
    <div className="ds-grid">
      <section>
        <h2>Buttons</h2>
        <div className="ds-row">
          <Button onClick={() => save(!saved)}>
            {saved ? <Check /> : <Plus />}
            {saved ? 'Added' : 'Add'}
          </Button>
          <Button variant="secondary" onClick={() => save(false)}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => save(false)}>
            Remove
          </Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="ds-row">
          {(['xs', 'sm', 'lg'] as const).map((size, i) => (
            <Button
              key={size}
              size={size}
              variant="secondary"
              onClick={() => save(true)}
            >
              {['Compact', 'Regular', 'Large'][i]}
            </Button>
          ))}
        </div>
      </section>
      <section>
        <h2>Switches</h2>
        <div className="ds-row">
          <ToggleSample initial />
          <ToggleSample initial={false} />
          <label>
            <Switch disabled />
            Disabled
          </label>
          <label>
            <Switch loading />
            Loading
          </label>
        </div>
        <div className="ds-row">
          <label>
            <Checkbox defaultChecked />
            Files
          </label>
          <label>
            <Checkbox />
            Links
          </label>
          <RadioGroup
            className="flex items-center gap-4"
            aria-label="Execution mode"
            defaultValue="ask"
          >
            <label>
              <RadioGroupItem value="ask" />
              Ask
            </label>
            <label>
              <RadioGroupItem value="auto" />
              Auto
            </label>
          </RadioGroup>
        </div>
      </section>
      <section>
        <h2>Reasoning</h2>
        <ReasoningEffortPanel showToggle />
      </section>
      <section>
        <h2>Slider</h2>
        <div className="ds-between">
          <span>Model memory</span>
          <output>{amount}%</output>
        </div>
        <Slider
          aria-label="Model memory"
          aria-valuetext={amount + '%'}
          value={[amount]}
          onValueChange={([v]) => adjust(v)}
          showTicks
        />
        <Slider aria-label="Unavailable memory" defaultValue={[65]} disabled />
      </section>
      <section>
        <h2>Fields</h2>
        <div className="ds-search">
          <Search size={16} />
          <Input
            aria-label="Search models"
            className="bg-muted border-0 shadow-none ps-9"
            placeholder="Search models"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <Input
          aria-label="Project folder"
          disabled
          className="bg-muted border-0 shadow-none"
          value="/Projects/Atlas"
        />
      </section>
      <section>
        <h2>Menus and overlays</h2>
        <div className="ds-row">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary">
                View
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuCheckboxItem
                checked={showFiles}
                onCheckedChange={files}
              >
                Project files
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={history}
                onCheckedChange={remember}
              >
                History
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="secondary">Popover</Button>
            </PopoverTrigger>
            <PopoverContent
              callout
              aria-label="Reasoning options"
              className="p-0"
            >
              <ReasoningEffortPanel showToggle className="p-4" />
            </PopoverContent>
          </Popover>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="secondary">Dialog</Button>
            </DialogTrigger>
            <DialogContent className="border-0 rounded-2xl">
              <DialogTitle>Reset view?</DialogTitle>
              <DialogDescription>
                Show project files and hide history.
              </DialogDescription>
              <div className="ds-row justify-end">
                <DialogClose asChild>
                  <Button variant="ghost">Cancel</Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button
                    onClick={() => {
                      files(true)
                      remember(false)
                    }}
                  >
                    Reset view
                  </Button>
                </DialogClose>
              </div>
            </DialogContent>
          </Dialog>
        </div>
        <div className="ds-row">
          {(
            [
              ['Copy', Copy],
              ['Open folder', Folder],
              ['Settings', Settings],
            ] as const
          ).map(([label, Icon]) => (
            <Tooltip key={String(label)}>
              <TooltipTrigger asChild>
                <Button size="icon" variant="ghost" aria-label={String(label)}>
                  <Icon />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{String(label)}</TooltipContent>
            </Tooltip>
          ))}
          <span className="text-muted-foreground text-xs">
            Hover or focus for tooltips
          </span>
        </div>
      </section>
    </div>
  )
}
