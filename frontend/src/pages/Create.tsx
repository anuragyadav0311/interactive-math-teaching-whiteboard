import { RoomEntryPage } from './RoomEntry.tsx'

/**
 * The /create page: a room creation form of its own.
 *
 * The form is shared with /join (RoomEntryPage), but the link target is a page
 * in its own right, so it is declared here under the route's name rather than
 * borrowed from the join flow.
 */
export function CreateRoomPage() {
  return <RoomEntryPage mode="create" />
}
