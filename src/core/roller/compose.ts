/**
 * What the message log's keys do to the text in the field. Each takes the line
 * as it stands and returns the line with the key applied, so a key and typing
 * can be mixed freely. They work on text, not on a parse: a half-typed line is
 * still something a key has to add to.
 */

import { DICE_LIMITS } from "./parse";

/** A die of these sides in the line, with what comes before its count. */
const dieOf = (sides: number): RegExp => new RegExp(`(^|[^a-z0-9_@])(\\d*)d${sides}(?!\\d)`, "gi");

/** The line's sum and the adv or dis at its end, if any. */
function splitKeyword(text: string): { sum: string; keyword?: "adv" | "dis" } {
  const match = /^(.*?)\s*\b(adv|dis)\s*$/i.exec(text);
  return match ? { sum: match[1].trim(), keyword: match[2].toLowerCase() as "adv" | "dis" } : { sum: text.trim() };
}

function join(sum: string, keyword: "adv" | "dis" | undefined): string {
  if (!keyword) return sum;
  return sum ? `${sum} ${keyword}` : keyword;
}

/** Appends a term to a sum, with a + unless the sum is empty or already ends in a sign. */
function append(sum: string, term: string): string {
  if (!sum) return term;
  return /[+\-−]$/.test(sum) ? `${sum}${term}` : `${sum}+${term}`;
}

/**
 * A die key: one more of that die. A line that already has one (the last, if it
 * has several) counts it up, so d6 tapped three times is 3d6, not d6+d6+d6.
 * Otherwise the die is added to the sum, ahead of an adv or dis.
 */
export function addDie(text: string, sides: number): string {
  const { sum, keyword } = splitKeyword(text);
  const matches = [...sum.matchAll(dieOf(sides))];
  const last = matches[matches.length - 1];
  if (!last) return join(append(sum, `d${sides}`), keyword);
  const count = Math.min((last[2] ? Number(last[2]) : 1) + 1, DICE_LIMITS.count.max);
  const at = last.index + last[1].length;
  const counted = `${sum.slice(0, at)}${count}d${sides}${sum.slice(at + last[0].length - last[1].length)}`;
  return join(counted, keyword);
}

/**
 * The adv or dis key: puts that keyword at the end, replacing the other, or takes
 * it off if it is already there. A line with no d20 gets one at its front, since
 * advantage is a d20's.
 */
export function toggleMode(text: string, mode: "adv" | "dis"): string {
  const { sum, keyword } = splitKeyword(text);
  if (keyword === mode) return sum;
  const hasD20 = dieOf(20).test(sum);
  const rolled = hasD20 ? sum : !sum ? "d20" : /^[+\-−]/.test(sum) ? `d20${sum}` : `d20+${sum}`;
  return join(rolled, mode);
}

/** Which of adv or dis the line ends with. */
export function modeOf(text: string): "adv" | "dis" | undefined {
  return splitKeyword(text).keyword;
}

/** A variable key: adds `@name` to the sum, ahead of an adv or dis. */
export function addVariable(text: string, name: string): string {
  const { sum, keyword } = splitKeyword(text);
  return join(append(sum, `@${name}`), keyword);
}
