import type { RouteName } from './routePaths.ts'

/** Static routes: every page the app links to as a plain URL. */
export type StaticRouteName = Exclude<RouteName, 'classroom'>

export interface PageMeta {
  /** Document title, identical to the one the client router sets on arrival. */
  title: string
  description: string
  /** Heading and line of copy for readers that get the page without JavaScript. */
  heading: string
  blurb: string
}

/**
 * One document per page: the title, description and stand-in copy the build
 * writes into `<route>/index.html`.
 *
 * The build used to copy the landing document into every page directory, so all
 * six pages were byte-identical shells and nothing - a crawler, a link audit, a
 * reader with JavaScript off - could tell `/login` from `/`. Both the emitted
 * documents and the client router read these values, so they cannot drift.
 * Kept free of DOM APIs: the Vite config imports this file.
 */
export const PAGE_META: Record<StaticRouteName, PageMeta> = {
  home: {
    title: 'Home | InkPlot',
    description:
      'InkPlot is a shared whiteboard for teaching mathematics: draw, insert equations and plot 2D and 3D graphs together, live.',
    heading: 'Work through math together.',
    blurb:
      'Draw on a shared board, insert equations, plot 2D and 3D graphs, and let every student follow along.',
  },
  login: {
    title: 'Sign In | InkPlot',
    description:
      'Sign in to InkPlot to host a live mathematics room or join a class with an invitation link.',
    heading: 'Sign in',
    blurb:
      'Sign in or create an account to host a room, join a class and keep your saved lessons.',
  },
  dashboard: {
    title: 'Dashboard | InkPlot',
    description:
      'Your InkPlot rooms, saved boards and recent lessons, with the account state that unlocks verified rooms.',
    heading: 'Dashboard',
    blurb: 'Open a room you host, pick up a saved board, or start a new room.',
  },
  account: {
    title: 'Account | InkPlot',
    description:
      'InkPlot account settings: display name, email verification and how you sign in.',
    heading: 'Account settings',
    blurb:
      'Verify your email address, set the name your students see and review how you sign in.',
  },
  create: {
    title: 'Create room | InkPlot',
    description:
      'Create an InkPlot room and open a shared mathematics whiteboard with equations and graphs.',
    heading: 'Create a room',
    blurb:
      'Name the room, open the shared board, and invite students when you are ready.',
  },
  join: {
    title: 'Join | InkPlot',
    description:
      'Join an InkPlot room with the invitation link or room code your teacher shared.',
    heading: 'Join a room',
    blurb:
      'Enter the room code from your teacher, or open the invitation link they shared.',
  },
  verifyEmail: {
    title: 'Verify email | InkPlot',
    description:
      'Confirm the email address on your InkPlot account to unlock rooms that require a verified email.',
    heading: 'Verify your email',
    blurb:
      'Confirm the address on your account so hosts can admit you to verified rooms.',
  },
}
