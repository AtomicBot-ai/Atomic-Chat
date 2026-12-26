export function WorkspaceFilename({
  name,
  middleEllipsis = false,
}: {
  name: string
  middleEllipsis?: boolean
}) {
  if (middleEllipsis && name.length > 18) {
    const characters = Array.from(name)
    return (
      <span className="workspace-filename workspace-filename-split">
        <span className="truncate">{characters.slice(0, -10).join('')}</span>
        <span className="truncate">{characters.slice(-10).join('')}</span>
      </span>
    )
  }
  return <span className="workspace-filename">{name}</span>
}
