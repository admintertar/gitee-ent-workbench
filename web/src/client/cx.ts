/** Tiny class-name joiner avoiding extra runtime imports in the browser bundle. */
export function cx(...parts: ReadonlyArray<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}
