import { equationContent } from './equationContent.ts'
import type {LessonSavePayload} from '../types/lesson.ts'

/** Shared by PUT, end-session payload and the UTF-8 keepalive size gate. */
export function lessonWireBody(p: LessonSavePayload) {
  return {elements:p.elements,equations:p.equations.map(equationContent),graphs:p.graphs,graph_annotations:p.graphAnnotations,
    ...(p.notes===undefined?{}:{notes:p.notes}),schema_version:3,base_revision:p.baseRevision}
}
