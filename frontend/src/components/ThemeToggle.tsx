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
      onClick={(event) => toggleTheme(event.currentTarget)}
      aria-pressed={theme === 'dark'}
      aria-label={`Switch to ${nextLabel} theme`}
      title={`Switch to ${nextLabel} theme`}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        {theme === 'dark' ? (
          <>
            <circle cx="8" cy="8" r="3.2" fill="currentColor" />
            <path
              d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3.05 3.05l1.13 1.13M11.82 11.82l1.13 1.13M12.95 3.05l-1.13 1.13M4.18 11.82l-1.13 1.13"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
          </>
        ) : (
          <path
            d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z"
            fill="currentColor"
          />
        )}
      </svg>
      <span className="theme-toggle-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
    </button>
  )
}
