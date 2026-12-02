/** Typed dice for the message log: parse, then roll against the character. */

export { simpleDiceParser, DICE_LIMITS } from "./parse";
export type { DiceParser, ParseResult, RollExpression, RollTerm } from "./parse";
export { evaluateRoll, describeRolled } from "./evaluate";
export type { EvaluateResult, RolledExpression, RolledTerm, VariableResolver } from "./evaluate";
export { characterVariables } from "./variables";
