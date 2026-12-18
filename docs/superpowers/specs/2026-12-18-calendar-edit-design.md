# Editing tasks from the calendar: design

Status: approved on 2026-12-18.

## Intent

Since the board shows only what is due, future tasks are visible only in the calendar. People need to correct and
plan them where they see them.

## Decisions

- **Clicking or tapping a chip** opens the same side panel as on the board: title, description, assignee, due date,
  repeat and status, with Save, Cancel and Delete. Same checks and messages ("That change could not be saved.", which
  account failed).
- **The panel is shared**, not copied: the board's edit panel becomes one component used by both screens.
- **Busy days (picked by the user):** clicking "+N more" opens a short list of all of that day's tasks; choosing one
  opens the edit panel.
- **After a save or delete** the calendar reloads the month shown. A task moved to another month leaves the view.
- **Tasks created directly in Google** stay read-only: their chips do not open the panel and are not focusable.
- **Keyboard:** chips that open are buttons, reachable with Tab and opened with Enter, like cards on the board.

## Approaches considered

- **"+N more" opens a list of the day (picked).** Keeps the grid tidy; one extra click on busy days.
- **Days grow to show every task.** Everything one click away, but busy weeks make the calendar tall and uneven.

## Not included

Creating a task by clicking an empty day; dragging a task to another day.

## Left to the builder

The component's name and props, and how the day list looks (a small dialog with one button per task is enough).
