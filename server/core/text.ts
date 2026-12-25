/**
 * Reads empty text as missing, so a default can follow it with `??`.
 *
 * @param text - The text. Spaces count as text: trim first where they should not.
 * @returns The text as it was given, or null when it is missing or empty.
 */
export function nonEmpty(text: string | null | undefined): string | null {
  return text ? text : null;
}
