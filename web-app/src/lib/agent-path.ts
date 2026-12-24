const WINDOWS_DRIVE_ABSOLUTE = /^[a-zA-Z]:[\\/]/
const WINDOWS_UNC_ABSOLUTE = /^\\\\(?![?.]\\)[^\\/]+\\[^\\/]+(?:\\|$)/
const WINDOWS_VERBATIM_DRIVE = /^\\\\\?\\[a-zA-Z]:\\/
const WINDOWS_VERBATIM_UNC = /^\\\\\?\\UNC\\[^\\]+\\[^\\]+(?:\\|$)/i

export function isWindowsAgentPath(value: string): boolean {
  return (
    WINDOWS_DRIVE_ABSOLUTE.test(value) ||
    WINDOWS_UNC_ABSOLUTE.test(value) ||
    WINDOWS_VERBATIM_DRIVE.test(value) ||
    WINDOWS_VERBATIM_UNC.test(value)
  )
}

export function isAbsoluteAgentPath(value: string): boolean {
  return value.startsWith('/') || isWindowsAgentPath(value)
}

// Only comparison keys are folded. Keep the original spelling for native I/O.
export function workspacePathKey(rootPath: string, path: string): string {
  return isWindowsAgentPath(rootPath)
    ? path.replaceAll('\\', '/').toLowerCase()
    : path
}

export function agentPathBasename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

export function workspacePath(root: string, relative: string) {
  if (!relative) return root
  const windows = isWindowsAgentPath(root)
  const separator = windows ? '\\' : '/'
  return (
    (root.endsWith(separator) ? root : root + separator) +
    (windows ? relative.replaceAll('/', separator) : relative)
  )
}
