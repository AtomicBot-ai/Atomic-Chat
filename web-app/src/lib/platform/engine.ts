// The Windows ARM64 app must also reject registrations and cached choices
// from releases that bundled the x64-only Windows Atomic Engine extension.
export function isEngineExcluded(
  provider: string,
  windows = IS_WINDOWS,
  arm64 = IS_ARM64
): boolean {
  return provider === 'atomic-engine' && windows && arm64
}
