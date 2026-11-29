import type { AnchorHTMLAttributes, MouseEvent } from 'react'
import { navigateTo } from './routes.ts'

interface RouterLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string
  replace?: boolean
}

export function RouterLink({ to, replace = false, onClick, ...rest }: RouterLinkProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }
    event.preventDefault()
    navigateTo(to, replace)
  }

  return <a href={to} onClick={handleClick} {...rest} />
}
