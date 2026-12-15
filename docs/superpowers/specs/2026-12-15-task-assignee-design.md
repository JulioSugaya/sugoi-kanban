# Task assignee and description: design

Approved in conversation on 2026-12-15. Supersedes the "each write goes to all accounts" goal of the
[original design](2026-12-14-sugoi-kanban-design.md).

## Intent

Each task belongs to one person, so the board shows who does what. (The purpose is our reading of the request.)

## Approaches: where account names come from

- **The Google profile (picked by the user):** filled in automatically; needs the extra `profile` permission, so
  accounts linked earlier sign in once more.
- **Typed by the user:** no new permission, but manual. Not picked.

## Design

- **Assignee:** required, chosen from the linked accounts by name, starting on the first one. The task is created
  only in that account.
- **Changing the assignee** moves the task: it is created in the new account first, then deleted from the old one.
  If the delete fails the task shows under both, the failure is reported, and saving again retries.
- **Description:** optional, multi-line, stored in the Google Tasks notes field.
- **Cards:** left edge and name tag in the assignee's account color; two lines of the description.
- **Accounts screen:** name with the email below. An account with no stored name offers Reconnect, which keeps its
  tasks and lists. Until then the part of the email before the @ stands in.
- **Calendar screen:** unchanged; chips already use the account color.
- **Lists** are still created in every account, so anyone can be assigned.
- **Tasks made directly in Google** stay read-only.
- **Older tasks with copies in several accounts** keep working; saving one in the edit panel keeps only the
  assignee's copy.

## Our calls

- Two accounts with the same name show their email after it, as they could not be told apart otherwise.
- Linking is refused when the Google Tasks permission was not granted, since Reconnect could now replace a
  working sign-in with one that cannot reach Tasks.
- A description has at most 8192 characters, Google's limit for notes.

## Non-goals

Several assignees per task; assigning to someone without a linked account; filtering by assignee.
