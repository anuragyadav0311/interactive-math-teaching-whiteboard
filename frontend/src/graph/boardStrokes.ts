import type { HighlightPoint } from '../types/board.ts'

export interface BoardStroke {
  id: string
  points: HighlightPoint[]
  color: string
  width: number
  opacity: number
  source: 'highlighter' | 'ink'
}

export interface BoardProjection {
  zoom: number
  toScene: (clientX: number, clientY: number) => HighlightPoint
}
