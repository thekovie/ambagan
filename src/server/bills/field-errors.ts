/** The refusals creating and editing an ambag have in common. */
export const BILL_FIELD_ERRORS = {
  TITLE_REQUIRED: "Give the ambag a title, like “Dinner at Gerry's”.",
  TITLE_TOO_LONG: "Keep the title under 80 characters.",
  NOTE_TOO_LONG: "Keep the note under 500 characters.",
  INVALID_DUE_DATE: "Pick a due date.",
  DUE_IN_PAST: "The due date can't be in the past.",
  BILL_CANCELLED: "This ambag was cancelled, so it can't be changed.",
  NO_METHOD: "Pick at least one way for friends to pay you back.",
  UNKNOWN_PARTICIPANT: "Someone in the split is no longer on the list. Refresh the page and check who is in.",
  NOBODY_TO_COLLECT_FROM: "Add at least one friend (other than yourself) to collect from.",
} as const;
