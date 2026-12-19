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
      'InkPlot is a shared whiteboard for mathematics: draw, insert equations and plot 2D and 3D graphs together, live.',
    heading: 'A shared space for mathematics.',
    blurb:
      'Write equations. Explore graphs. Solve problems together.',
  },
  login: {
    title: 'Sign In | InkPlot',
    description:
      'Sign in to InkPlot to host a live mathematics room or join with an invitation link.',
    heading: 'Sign in',
    blurb:
      'Sign in or create an account to host a room, join a session and return to your saved boards.',
  },
  dashboard: {
    title: 'Dashboard | InkPlot',
    description:
      'Your InkPlot rooms, waiting requests and saved boards.',
    heading: 'Dashboard',
    blurb: 'Open a room you host or joined, manage invitations, or return to a saved board.',
  },
  account: {
    title: 'Account | InkPlot',
    description:
      'InkPlot account settings: display name, email verification, appearance and sign-out.',
    heading: 'Account settings',
    blurb:
      'Update the name shown in rooms, verify your email address, choose a theme, or sign out.',
  },
  create: {
    title: 'Create room | InkPlot',
    description:
      'Create an InkPlot room and open a shared mathematics whiteboard with equations and graphs.',
    heading: 'Create a room',
    blurb:
      'Name the room, open the shared board, and invite participants when you are ready.',
  },
  join: {
    title: 'Join | InkPlot',
    description:
      'Join an InkPlot room using the invitation link shared by the host.',
    heading: 'Join a room',
    blurb:
      'Paste the invitation link from the host. They will admit you when you arrive.',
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
