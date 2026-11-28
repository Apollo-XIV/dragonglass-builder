/** An item's name as shown to the player: content names items as they read mid-sentence ("holy symbol"). */
export const itemDisplayName = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);
