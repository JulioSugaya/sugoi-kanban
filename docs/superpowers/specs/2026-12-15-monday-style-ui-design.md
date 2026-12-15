# monday.com-inspired UI: design

Approved in conversation on 2026-12-15. Replaces the "Visual style follows tasksboard.com" line of the
[original design](2026-12-14-sugoi-kanban-design.md); everything else there still holds.

## Intent

Make the app colourful, easy to scan and pleasant for daily use, in the spirit of monday.com's Kanban view.
(The purpose is our reading of the request, not the user's words.)

## Approaches

- **Kanban view (picked by the user):** keep the four columns and drag and drop, restyle around them.
- **Main table:** rows grouped by status. monday.com's best-known look, but needs a new way to move tasks. Not picked.

## Design

- **Navigation:** left sidebar on every signed-in screen (Board, Calendar, Accounts, Sign out), active screen
  highlighted. A top bar on narrow screens. Not shown on Login.
- **Columns:** solid status-coloured header with the label and a task count. To do grey, Doing orange,
  Blocked red, Done green.
- **Cards:** white, rounded, account colour as a small dot (status owns the large colour areas), date as "Dec 20".
- **Adding:** a "New task" button opens a small form.
- **Editing:** clicking a card opens a side panel with the same fields and actions as today.
- **Calendar, Accounts, Login:** same tokens: blue buttons, light background, rounded corners.

## Non-goals

monday.com's logo, name or artwork; dark mode; new features; API, data or Google sync changes; merging the
per-account copies of a task.

## Constraints

Vue 3 and plain CSS as today, no new dependencies. Text on coloured areas stays readable (WCAG AA). Dialogs
work from the keyboard (focus moves in, Escape closes). Existing behaviour and its tests are kept.

## Left to the builder

Exact colour values, spacing, icons and the narrow-screen breakpoint.
