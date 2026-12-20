# Classroom workspace UI

Workspace behaviour contract, revised in M8.S4 and M8.S5. The classroom is a canvas-first spatial editor. Collaboration, admission, graph mathematics, durable saves and PDF export retain their existing contracts.

## Workspace tool group and properties

- The pinned Excalidraw 0.18.1 editor owns the native tools and renders its supported `renderTopRightUI` extension. The desktop layout places the native drawing tools and app mathematics actions adjacent in a centered row with a divider. Narrow editors use intentional wrapped groups. The extra native tools remain available through their native controls; InkPlot's laser replaces the duplicate native laser action.
- Write permission presents the native creation tools, equations and graphs. Highlight permission independently presents Laser and Highlighter. A participant without write permission gets direct Select and Hand, plus their own highlight eraser when highlighting is permitted. A fully read-only participant retains navigation and graph inspection. Live permission changes alter the controls in the current session.
- There is one drawing mode in `DrawingToolsProvider`. Native-only tools (Image, Frame, Magic frame and Embed) have board-only modes and no graph annotation representation. Selecting a supported native-only mode leaves the Highlighter or Laser mode. The Highlighter's native Hand parking is an implementation detail.
- Properties share one leading dock. Native style and shape property controls remain Excalidraw-owned; the custom Drawing and selected-object sections use a layout adapter into the same dock. Drawing properties and the selected graph, equation or annotation can open and collapse independently. The properties toggle hides the entire dock. Selection of an appropriate drawing mode automatically expands its applicable section. Graph attachment and history are relevant to graph marks; Hand does not show ordinary drawing style settings. Highlight colour and width apply consistently to board, 2D and 3D view strokes; transient highlight opacity remains the established session rendering value. Native opacity, fill and element styles remain editable through the native properties controls. The dock scrolls, and becomes a bottom sheet in the mobile editor. Expanded views bring the same properties into the expanded dialog. The Pen’s neutral swatch follows the workspace theme: it is light on a dark board and dark on a light board, including strokes drawn over graphs. Changing the theme does not recolour the saved mark or its light-paper export.
- With Highlighter selected, writable equation-card buttons still respond to pointer, touch, and keyboard without changing tools or starting a mark. The equation body itself remains a draw-through area. A viewer does not gain equation editing controls by having highlighting permission.
- A graph's card keeps movement, essential navigation and graph actions. Its detailed mathematical, appearance and view controls live in the contextual inspector. View contains **Sync view with everyone** for the host and **Follow shared view** when a participant has a private window/camera. Projection belongs in the 3D View section. New cards are placed clear of desktop properties; existing placement and graph coordinate systems remain stored at their original positions.
- **Marks** in the selected graph’s dock lists saved ink and labels without covering the plot. A row identifies its mark on the graph and shows its numbered name, author, and attachment: Graph for 2D, View or Surface for 3D. In 2D, clicking a mark with Select opens the same tab. In 3D, the card’s actions also offer a shortcut to Marks. Editing and deleting still require permission, and Undo uses the existing mark history. Laser and session highlights are separate.
- **Math** in the 3D dock lists the five construction types and explains which visible surfaces or curves are needed. Adding one shows its result and setup summary first. Open **Settings** to change sources, bounds or the reference plane, and **Calculation details** to see numerical diagnostics. Use **Hide on graph** to keep a construction without showing it. Viewers can inspect results and diagnostics, not change the scene.

## Mathematical editors

- Contextual menus, colour palettes and help popovers open within the trigger's active native modal when applicable. On the board they are portalled to the document body. Positioning accounts for the dialog and viewport, including scroll, resize and keyboard access to off-screen board-card triggers. Escape dismisses the active nested overlay, and focus returns to its trigger or the next surviving row after removal.
- The 2D editor prioritizes colour, expression, optional name, visibility and the per-curve actions. New curve expressions start empty and identify an invalid or missing expression inline. The six-curve limit remains. Domain restriction, line appearance, axis range, parameters and other settings are disclosed separately. A shared syntax-help control and examples cover expression entry. The live preview stays beside the scrolling function list on wide screens and stacks on narrow screens.
- The 3D editor uses the same colour palette, visibility and contextual-menu controls for surfaces, planes, parametric curves and points. Object type, applicable expressions and advanced mathematical options retain their existing meaning. The three-surface and eight-object limits are enforced by the add and duplicate controls. Type changes that replace a non-default draft require confirmation. The preview uses the real 3D renderer. Revoking write permission disables submission of a still-open graph draft and identifies the reason. Regranting write permission makes the retained draft editable and saveable again.
- The equation editor hosts the pinned MathLive keyboard in its native modal using the supported keyboard container and layout APIs. An explicit Show keyboard / Hide keyboard control opens a wider desktop dialog, while the equation field, KaTeX preview and submission actions remain reachable. Narrow and short screens allow nonessential content to scroll. The numeric, symbols, alphabetic and Greek layouts remain available. MathLive's menus and variants remain inside the interactive editor, and the shared container and listeners are restored on close. The existing dirty-draft guard and equation validation remain authoritative. Loss of write permission closes the equation editor and its keyboard.

## Board menu

InkPlot owns the single **Board menu**. It uses the same commands and
permissions as the earlier menu, but opening it expands a section above the
contextual dock instead of painting over it. The dock moves down to make room
and returns to its previous position on close, without changing the selected
tool, graph, or inspector tab. Keyboard activation, Tab and Escape work like
an ordinary disclosure. Reduced-motion users get the same layout without the
transition. On phones the trigger remains at bottom left; the command list
and the properties under it can scroll independently.

| Action | Audience and behaviour |
| --- | --- |
| Export board | Authorized lesson owner. Opens the existing whole board, current view and page range PDF dialog. |
| Find on canvas | All admitted users. Finds native text and app equation LaTeX and rendered graph labels. Selecting a result navigates the local viewport. |
| Enter/Exit fullscreen | All admitted users. Toggles the application's board focus mode; People remains accessible from its menu in focus mode. |
| Keyboard shortcuts | Shows the implemented navigation, permitted native tools and mathematics shortcuts. |
| Board settings | Local grid, contextual properties visibility and theme preferences. |
| Clear board | Connected host only, through the existing explicit destructive confirmation. |

The social links, native Save to, duplicate export and Library UI remain suppressed. Native tools, editor data, and licensing are preserved.

## Header control model

The compact header contains room title, save and connection status, permission indication, People, a host-only Invite control, secondary classroom options and Leave. On a narrow screen the secondary menu contains Leave and compact actions use their accessible labels. The secondary menu also opens room access/People and theme selection. Session-management and room-access controls remain in People for the authorized host.

## Roster panel

The panel is the existing `PermissionPanel` — no second roster, no duplicated
permission logic. Only its framing changed.

| Viewport | Behaviour |
| --- | --- |
| ≥ 901 px | Docked column beside the board, **closed by default**. |
| ≤ 900 px | Absolute overlay over the board (`App.css` media query), **closed on first load**, with a backdrop. |

The panel remembers a deliberate user choice. Narrow viewports start without covering the board. The resize separator is bounded to the leading edge; participant action menus are portalled above it and own pointer hit tests.

Dismissal paths (all three exist so the panel is never a dead end):

1. **Close button** in the panel header (`aria-label="Close participant panel"`).
2. **Backdrop** — mouse dismissal for the overlay; decorative and `aria-hidden`,
   since keyboard users have the other two paths.
3. **Escape** — only while the panel is an *overlay*. On wide screens Escape is
   left to Excalidraw, which uses it to cancel the current draw. Escape is also
   ignored while a modal dialog is open, so the dialog keeps ownership.

Every dismissal returns focus to the People toggle, so keyboard users are never
stranded on a removed element.

## Join policy and email verification

Two surfaces were added for the optional domain restriction. Both are quiet by
design: an unverified account can use everything except a room that chose to
limit itself.

| Surface | Where | Who sees it |
| --- | --- | --- |
| **Who can join?** (create form) | Home page, under the room name | Anyone creating a room. The restricted option is disabled, with a reason, when the server cannot confirm addresses. |
| **Who can join** (roster panel) | `PermissionPanel`, under *Share Invite Link* | The host, while the room is live. Opens `RoomPolicyDialog`. |
| **Confirm your email address** | Dashboard, above the room list | Signed-in, unverified accounts on a server that can send mail. Dismissible with *Not now*. |
| **`/verify-email?token=…`** | Its own route | Anyone opening a link. The token stays in the query string, never in the path, so it cannot end up in a shared screenshot of the address bar. |

The policy dialog reports `admitted_outside_policy` rather than acting on it:
people already in the room keep their access when a host tightens the rule, and
the host decides whether to remove anyone. The roster flags the two facts a host
needs (`email_verified`, `domain_matches_policy`) on each row, and only for the
host.

Verification is deliberately not a modal, not a banner across the board, and not
a blocker. It is one card that can be dismissed, because the product works
without it.

## Keyboard map

| Key | Where | Effect |
| --- | --- | --- |
| `Tab` (first press) | any page | Reveals the **Skip to main content** link, which moves focus to `#main-content`. |
| `Tab` / `Shift+Tab` | everywhere | Standard order; the disclosure panel follows its toggle in DOM order. |
| `Enter` / `Space` | Classroom options button | Opens/closes the session actions. |
| `Escape` | Classroom options menu open | Closes the menu, returns focus to the Classroom options button. |
| `Escape` | Roster overlay open (≤900 px) | Closes the panel, returns focus to the People toggle. |
| `Escape` | Any modal dialog | Closes the dialog through its own handler. |
| `Escape` | Visible drawing or object properties | Collapses the relevant contextual section while retaining the active drawing mode. |
| `Ctrl/Cmd+F` | Board | Opens Find on canvas. |
| `Shift+E`, `Shift+G` | Writer | Opens the equation editor or Add graph picker. |
| `K` | Highlight-authorized user | Selects or exits the shared laser. |
| `←` `→` `↑` `↓` | Graph move handle (focused) | Nudges the card 8 px; `Shift` makes it 24 px. |
| `←` `→` `↑` `↓` | Graph resize handle (focused) | Resizes by 8 px; `Shift` 24 px, clamped to the minimum size. |
| `Cmd/Ctrl+Z` | Focus inside a graph card | Undoes that graph's last change **only**. The event is swallowed before Excalidraw's document-level handler sees it, so a graph undo never reverts a stroke and a board undo never reverts a graph. |
| `Cmd/Ctrl+Shift+Z`, `Cmd/Ctrl+Y` | Focus inside a graph card | Redoes that graph's last change. |
| `←` `→` `↑` `↓` | Graph plot (focused) | Moves the inspection cursor in data space and runs the same hit test as the pointer. A viewer with no write permission keeps this path: their card is click-through, so it is the only one they have. |
| `Enter` / `Space` | Graph plot (focused) | Pins the coordinate under the cursor. |
| `Escape` | Graph plot (focused) | Clears the cursor and the pinned coordinate. |
| `Enter` | Annotation label input | Commits the label. |
| `Escape` | Annotation label input | Discards it. |

A read-only card's plot is still a tab stop, because reading a coordinate is not a
write. Drawing mode is the one state that removes it from the tab order, since the
annotation layer takes the pointer and the keys.

Focus rings come from one global `:where(a, button, input, select, textarea, summary,
[tabindex]):focus-visible` rule (3 px `#4f46e5`, 2 px offset), so every interactive
surface shows a ring without per-component styling. The only `outline: none`
suppressions are the programmatic `<main>` target and the MathLive field, both
asserted by `src/a11y.test.ts`.

## Contrast

The historical M4 measurement on rendered pages found: `/`, `/login`, and
`/dashboard` have **zero** WCAG AA failures; the classroom has zero failures in
app-owned UI. The 10 remaining failures are Excalidraw's own keybinding hints and
canvas hint text (1.98:1), which are third-party styles inside the board engine —
restyling them would mean overriding Excalidraw internals, so they are documented
rather than changed.

## Known limitations

The following historical limitations are retained where applicable:
- **Excalidraw's own keybinding hints and canvas hint text** fail WCAG AA at
  1.98:1. They are third-party styles inside the board engine, so they are
  measured and documented rather than restyled.
- **No jsdom/testing-library harness.** Chrome and accessibility rules are covered
  by pure-function tests, source guards and a real-browser run rather than
  rendered component tests.
- **The "voice and video happen in your own meeting app" note** is product copy
  pending a decision, not a defect.

The mathematical PageBackdrop parameters outside the classroom remain the restored product values. Foreground workspace controls and the dark destructive button use the existing theme token sets.

## Empty, loading, and error states

Unchanged by the chrome batches: the waiting room, removed-from-room, session-ended,
and join screens keep their existing explicit copy. The roster keeps its empty state
("No students in this session yet") and its waiting-room group with per-participant
Admit/Decline. Participants never see the roster, the board, or host controls
before admission — that gate is enforced server-side and was not touched.



## S8 current controls

The [feature inventory](current-feature-inventory.md) maps visible actions and
keyboard families to their current permission and persistence behavior. Older
milestone reports mentioning native Open/Reset or the former separate export
footer are historical; the shipped board menu owns the current export and
clear actions. Retrying a 3D view is a local renderer action, not a change to
the collaborative graph.
