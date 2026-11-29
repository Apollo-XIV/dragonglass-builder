/** An item's name as shown to the player: content names items as they read mid-sentence ("holy symbol"). */
export const itemDisplayName = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * A name split from a trailing aside that is a phrase rather than part of the name: "holy symbol
 * (a gift to you when you entered the priesthood)" is a Holy symbol with a story, where "Rations
 * (1 day)" and "Arrows (20)" are names. An aside of four words or more is a phrase.
 */
export function nameAside(name: string): { name: string; aside?: string } {
  const match = /^(.+?)\s*\(([^()]+)\)\s*$/.exec(name);
  if (!match || match[2].trim().split(/\s+/).length < 4) return { name };
  const aside = match[2].trim();
  return { name: match[1], aside: aside.charAt(0).toUpperCase() + aside.slice(1) };
}
