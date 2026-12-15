# Manage calendars screen and dark mode: design

Approved in conversation on 2026-12-15.

## Intent

Keep the Calendar screen for viewing and manage calendars on a screen of their own, like Accounts. Make the app
comfortable at night. (The purpose is our reading of the request.)

## Approaches: what a calendar's color changes

- **The calendar itself (picked by the user):** a dot beside its name on Board and Calendar, and the weekday header of
  the month. Tasks keep their assignee's color.
- **The tasks in the month view:** all labels would share one color and no longer show whose they are. Not picked.

## Design

- **Manage calendars** in the sidebar: a create form (name, color) and a row per calendar with swatch, Rename, Delete.
  The create form leaves the Calendar screen; screens with no calendar link here.
- **Rename** happens in place and in every Google account. The app takes the new name once one account accepted it and
  names the accounts that failed; saving the same name again retries. If every account fails nothing changes.
- **Delete** asks first, then permanently deletes the list and all its tasks, including ones added directly in Google,
  from every linked account. If an account fails, the calendar stays listed so the delete can be retried.
- **Color** is stored only in the app; Google Tasks has no list colors.
- **Dark mode:** System, Light or Dark in the sidebar, starting on System, remembered per browser, used on Login too.

## Our calls

- A list already deleted in Google counts as done for both rename and delete.
- Status and account colors are the same in both themes; text on them is already checked for contrast.

## Non-goals

Reordering, sharing or archiving calendars; undoing a delete; storing the theme on the server.
