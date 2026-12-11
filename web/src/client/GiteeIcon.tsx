/** Gitee Enterprise workbench icon mark. */

export interface GiteeIconProps {
  readonly size?: number
}

/** Render a crisp 1px-stroke currentColor workbench mark at the requested size. */
export function GiteeIcon({ size = 16 }: GiteeIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <rect x="2" y="2.25" width="12" height="11.5" rx="2.25" stroke="currentColor" strokeWidth="1.2" />
      <path d="M5.75 2.5V13.5M10.75 2.5V13.5" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="8.25" cy="6.25" r="1.1" fill="currentColor" />
      <path d="M7.25 10H9.25" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}
