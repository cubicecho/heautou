import type { ReactNode } from 'react';
import { ItemDescription } from '@/components/ui/item';

/** A list row's description and meta, with its badges placed for the width. */
interface BadgedRow {
  description: ReactNode;
  meta: ReactNode;
}

/**
 * Places a list row's badges by width: at the row's far end beside its buttons from `sm` up, and on a line of their
 * own under the description on a phone, where beside the buttons they squeeze the row's name to a letter.
 *
 * @param description - The row's line under its title.
 * @param badges - The badges, or null when it has none.
 * @returns The `description` and `meta` to give `ListItem`.
 */
export function badgedRow(description: string, badges: ReactNode): BadgedRow {
  if (badges === null) {
    return { description, meta: null };
  }
  return {
    description: (
      <>
        <ItemDescription>{description}</ItemDescription>
        <span className="flex flex-wrap gap-1 pt-1 sm:hidden">{badges}</span>
      </>
    ),
    meta: <span className="hidden items-center gap-1 sm:flex">{badges}</span>,
  };
}
