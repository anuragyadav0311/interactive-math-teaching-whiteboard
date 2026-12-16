import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PAGE_META, type StaticRouteName } from './pageMeta.ts'
import { parseRoute, ROUTE_DEFINITIONS, ROUTE_PATHS } from './routes.ts'

describe('parseRoute', () => {
  it('reads the verification token from the query string', () => {
    expect(parseRoute('/verify-email', '?token=abc123')).toEqual({
      name: 'verifyEmail',
      token: 'abc123',
    })
  })

  it('keeps the token out of the path', () => {
    // A path segment ends up in history and in screenshots of the address bar.
    // The route exists at /verify-email regardless of what follows the query.
    expect(parseRoute('/verify-email/abc123')).toEqual({
      name: 'home',
      prefillJoinCode: undefined,
    })
  })

  it('tolerates a link with no token instead of throwing', () => {
    expect(parseRoute('/verify-email')).toEqual({ name: 'verifyEmail', token: '' })
  })

  it('still resolves the routes that existed before', () => {
    expect(parseRoute('/')).toEqual({ name: 'home', prefillJoinCode: undefined })
    expect(parseRoute('/login')).toEqual({ name: 'login' })
    expect(parseRoute('/dashboard')).toEqual({ name: 'dashboard' })
    expect(parseRoute('/join/ABC')).toEqual({ name: 'join', roomId: 'ABC' })
    expect(parseRoute('/classroom/MATH-123')).toEqual({
      name: 'classroom',
      roomId: 'MATH-123',
    })
  })

  it('declares a unique literal path for every route it serves', () => {
    const paths = ROUTE_DEFINITIONS.map((definition) => definition.path)
    expect(new Set(paths).size).toBe(paths.length)
    expect(paths).toEqual(expect.arrayContaining(['/', '/login', '/dashboard']))
  })

  it('resolves account settings and separate create and join pages', () => {
    expect(parseRoute('/account')).toEqual({ name: 'account' })
    expect(parseRoute('/create')).toEqual({ name: 'create' })
    expect(parseRoute('/join')).toEqual({ name: 'join', roomId: undefined })
    expect(parseRoute('/join/a%2')).toEqual({ name: 'join', roomId: 'a%2' })
  })

  it('parses the concrete form of every declared route path', () => {
    for (const definition of ROUTE_DEFINITIONS) {
      const concrete = definition.path.replace(':roomId', 'ABC')
      expect(parseRoute(concrete).name, concrete).toBe(definition.name)
    }
  })
})

const SRC = fileURLToPath(new URL('../', import.meta.url))
const LINK_PATTERNS = [
  /to="(\/[^"]*)"/g,
  /to=\{['"](\/[^'"]*)['"]\}/g,
  /navigateTo\(['"](\/[^'"]*)['"]\)/g,
  /navigateTo\(`(\/[^`]*)`\)/g,
]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.')
      ? [path]
      : []
  })
}

/** The page a link target reaches: query, hash and template tail dropped. */
function linkedPath(target: string): string {
  const path = target.split('?')[0].split('#')[0].split('${')[0].replace(/\/+$/, '')
  return path === '' ? '/' : path
}

/** Declared pages plus the static base of a dynamic one (`/classroom`). */
const ACCEPTED_PATHS = new Set<string>(['/'])
for (const definition of ROUTE_DEFINITIONS) {
  ACCEPTED_PATHS.add(definition.path)
  if (definition.path.includes('/:')) {
    ACCEPTED_PATHS.add(definition.path.slice(0, definition.path.indexOf('/:')))
  }
}

describe('internal links', () => {
  it('never targets a page the route table does not declare', () => {
    const dead: string[] = []
    let seen = 0
    for (const file of sourceFiles(SRC)) {
      const source = readFileSync(file, 'utf8')
      for (const pattern of LINK_PATTERNS) {
        for (const match of source.matchAll(pattern)) {
          seen += 1
          const path = linkedPath(match[1])
          if (!ACCEPTED_PATHS.has(path) && parseRoute(path).name === 'home') {
            dead.push(`${match[1]} in ${file.slice(SRC.length)}`)
          }
        }
      }
    }
    expect(seen).toBeGreaterThanOrEqual(5)
    expect(dead).toEqual([])
  })

  it('keeps classroom dashboard links tied to the declared route constant', () => {
    const literals: string[] = []
    for (const relative of [
      'pages/ClassroomPage.tsx',
      'components/Classroom/ClassroomHeader.tsx',
    ]) {
      const source = readFileSync(join(SRC, relative), 'utf8')
      if (/to="\/dashboard"|navigateTo\('\/dashboard'\)/.test(source)) {
        literals.push(relative)
      }
    }
    expect(literals).toEqual([])
  })

  it('declares each static page address literally in one table', () => {
    const declared = new Set(ROUTE_DEFINITIONS.map((definition) => definition.path))
    for (const [name, path] of Object.entries(ROUTE_PATHS)) {
      expect(path.startsWith('/'), name).toBe(true)
      expect(declared.has(path), path).toBe(true)
      expect(parseRoute(path).name, path).toBe(name)
    }
  })

  it('names every linked page its own document', () => {
    // Every page the build emits used to be a byte-identical copy of the landing
    // document: one title, one description, no heading, so a crawler or a reader
    // without JavaScript could not tell /login from /. Each page now carries its
    // own title, description and heading, and all of them stay distinct.
    const staticRoutes = ROUTE_DEFINITIONS.filter(
      (definition) => !definition.path.includes(':'),
    )
    const titles = staticRoutes.map((definition) => {
      const meta = PAGE_META[definition.name as StaticRouteName]
      expect(meta, definition.path).toBeDefined()
      expect(meta.description.length, definition.path).toBeGreaterThan(40)
      expect(meta.heading.length, definition.path).toBeGreaterThan(3)
      return meta.title
    })
    expect(new Set(titles).size).toBe(titles.length)
    expect(titles.every((title) => title.endsWith(' | InkPlot'))).toBe(true)
  })
})
