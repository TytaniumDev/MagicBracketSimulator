/**
 * Checks a decklist against the card limits of the Commander Brackets
 * (December 14, 2026 update) and returns the lowest bracket they allow.
 *
 * Card limits per bracket:
 *   1 Exhibition / 2 Battlecruiser: no Game Changers, no two-card combos
 *   3 Clash: up to 3 Game Changers, none of them Permanent Fast Mana, no two-card combos
 *   4 High-Power: up to 6 Game Changers, up to 3 of them Permanent Fast Mana
 *   5 Unlimited: no limits
 *
 * Intent-based limits (extra turns, mass land denial, combos not in
 * KNOWN_TWO_CARD_COMBOS) can't be read from names, so this is a floor.
 */
import type { BracketCheck, DeckCard, GameChangerCategory, GameChangerHit } from '@shared/types/deck';
import { GAME_CHANGERS, KNOWN_TWO_CARD_COMBOS, normalizeCardName } from './game-changers';

const BRACKET_3_MAX_GAME_CHANGERS = 3;
const BRACKET_4_MAX_GAME_CHANGERS = 6;
const BRACKET_4_MAX_FAST_MANA = 3;

const LIST_ORDER: { name: string; category: GameChangerCategory }[] = (
  Object.entries(GAME_CHANGERS) as [GameChangerCategory, readonly string[]][]
).flatMap(([category, names]) => names.map((name) => ({ name, category })));

export function assessBracket(cards: readonly DeckCard[]): BracketCheck {
  const inDeck = new Set(cards.map((card) => normalizeCardName(card.name)));
  const has = (name: string) => inDeck.has(normalizeCardName(name));

  const gameChangers: GameChangerHit[] = LIST_ORDER.filter((entry) => has(entry.name));
  const fastManaCount = gameChangers.filter((hit) => hit.category === 'permanentFastMana').length;
  const twoCardCombos = KNOWN_TWO_CARD_COMBOS.filter(([a, b]) => has(a) && has(b)).map(
    ([a, b]): [string, string] => [a, b],
  );

  return {
    gameChangers,
    fastManaCount,
    twoCardCombos,
    lowestBracket: lowestBracket(gameChangers.length, fastManaCount, twoCardCombos.length > 0),
  };
}

function lowestBracket(gameChangerCount: number, fastManaCount: number, hasCombo: boolean): BracketCheck['lowestBracket'] {
  if (!hasCombo && gameChangerCount === 0) return 1;
  if (!hasCombo && gameChangerCount <= BRACKET_3_MAX_GAME_CHANGERS && fastManaCount === 0) return 3;
  if (gameChangerCount <= BRACKET_4_MAX_GAME_CHANGERS && fastManaCount <= BRACKET_4_MAX_FAST_MANA) return 4;
  return 5;
}
