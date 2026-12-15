/**
 * Deck detail types shared by the API (`GET /api/decks/:id`) and the
 * frontend deck page.
 */

/** One line of a decklist: how many copies of which card, and which printing. */
export interface DeckCard {
  quantity: number;
  /** Card name without set/collector suffix (e.g. "Sol Ring", not "Sol Ring|C21|263"). */
  name: string;
  /** Set code of the printing, lower case (e.g. "c21"). Absent when the list doesn't say. */
  setCode?: string;
  /** Collector number of the printing within `setCode` (e.g. "263"). */
  collectorNumber?: string;
}

/** A deck's results across every recorded game. Null when it has never played. */
export interface DeckStats {
  /** Bayesian-adjusted win rate as a percentage (same score as the leaderboard). */
  rating: number;
  gamesPlayed: number;
  wins: number;
  winRate: number;
  /** Mean winning turn across resolved wins. Null when no win has a recorded turn. */
  avgWinTurn: number | null;
  /** 16 bins — indexes 0..14 map to turns 1..15, index 15 is "16+". Null when no data. */
  winTurnHistogram: number[] | null;
}

export interface DeckDetail {
  id: string;
  name: string;
  primaryCommander: string | null;
  colorIdentity: string[];
  isPrecon: boolean;
  setName: string | null;
  link: string | null;
}

/** The five Game Changer groups from the December 14, 2026 Commander Brackets update. */
export type GameChangerCategory =
  | 'disruption'
  | 'tutor'
  | 'resourceAdvantage'
  | 'permanentFastMana'
  | 'comboPiece';

export interface GameChangerHit {
  /** Card name as the Game Changers list spells it. */
  name: string;
  category: GameChangerCategory;
}

/**
 * What a deck's cards say about its Commander Bracket. This checks card limits
 * only; intent (extra turns, mass land denial, most combos) is up to the player.
 */
export interface BracketCheck {
  /** Game Changers in the deck (commanders included), in list order. */
  gameChangers: GameChangerHit[];
  /** How many of `gameChangers` are Permanent Fast Mana. */
  fastManaCount: number;
  /** Known two-card combos found in the deck, each as its two card names. */
  twoCardCombos: [string, string][];
  /**
   * Lowest bracket the deck's cards allow. 1 means Bracket 1 or 2, which share
   * the same card limits and differ only in what the deck is built for.
   */
  lowestBracket: 1 | 3 | 4 | 5;
}

export interface DeckDetailResponse {
  deck: DeckDetail;
  /**
   * False when the deck is no longer in the deck library (e.g. a precon the
   * Archidekt sync removed) but its results remain. The lists are then empty.
   */
  decklistAvailable: boolean;
  commanders: DeckCard[];
  /** Main deck, in decklist order. */
  cards: DeckCard[];
  stats: DeckStats | null;
  /** Null when the decklist isn't available. */
  bracket: BracketCheck | null;
}
