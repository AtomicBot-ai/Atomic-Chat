import { createContext, useContext, useState, type ComponentProps } from 'react'
import { Block } from 'streamdown'
import { ChatTaskScope } from '@/lib/chat-tasks'
import { readTaskMarks, saveTaskMarks } from '@/lib/chat-task-marks'

const MarkdownBlockIndex = createContext(0)

export function ChatTaskMarkdownBlock(props: ComponentProps<typeof Block>) {
  return (
    <MarkdownBlockIndex.Provider value={props.index}>
      <Block {...props} />
    </MarkdownBlockIndex.Provider>
  )
}

type TaskInputProps = ComponentProps<'input'> & {
  node?: import('hast').Element
}

export function ChatTaskInput({ node, ...props }: TaskInputProps) {
  const scope = useContext(ChatTaskScope)
  const block = useContext(MarkdownBlockIndex)
  const offset = node?.properties.dataChatTaskOffset
  if (scope === undefined || typeof offset !== 'number')
    return <input {...props} />

  const taskId = JSON.stringify([scope.part, block, offset])
  return (
    <TaskCheckbox
      {...props}
      key={scope.threadId + taskId}
      threadId={scope.threadId}
      taskId={taskId}
    />
  )
}

function TaskCheckbox({
  threadId,
  taskId,
  checked = false,
  ...props
}: ComponentProps<'input'> & { threadId: string; taskId: string }) {
  const [marked, setMarked] = useState(() => {
    const saved = readTaskMarks(threadId)[taskId]
    return typeof saved === 'boolean' ? saved : undefined
  })
  return (
    <input
      {...props}
      disabled={false}
      checked={marked ?? checked}
      onChange={(event) => {
        const next = event.currentTarget.checked
        const marks = readTaskMarks(threadId)
        if (next === checked) delete marks[taskId]
        else marks[taskId] = next
        setMarked(marks[taskId])
        saveTaskMarks(threadId, marks)
      }}
    />
  )
}
