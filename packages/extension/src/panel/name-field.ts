/**
 * Hard Rule 7 is about what the person types into websites. These are Anchor's own fields in
 * its own pages: the name a button or task should have, the helper's email address. Reading them
 * is the purpose of the field, so this is the one audited place Anchor reads `.value`.
 */
export function readNameField(input: HTMLInputElement): string {
  // eslint-disable-next-line no-restricted-syntax -- audited: Anchor's own name field, not a page input
  return input.value;
}
