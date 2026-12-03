import { useTheme } from '../store/useTheme.ts'

/**
 * Light/dark switch. Rendered in both the site header and the classroom header
 * so the theme is reachable from every page.
 */
export function ThemeToggle({ className = 'btn btn-ghost btn-sm' }: { className?: string }) {
  const { theme, toggleTheme } = useTheme()
  const nextLabel = theme === 'dark' ? 'light' : 'dark'

  return (
    <button
      type="button"
      className={className}
      onClick={toggleTheme}
      aria-pressed={theme === 'dark'}
      aria-label={`Switch to ${nextLabel} theme`}
      title={`Switch to ${nextLabel} theme`}
    >
      <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
      <span className="theme-toggle-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
    </button>
  )
}
