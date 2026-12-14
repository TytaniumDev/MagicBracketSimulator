import type { BracketCheck, GameChangerCategory } from '@shared/types/deck';

const CATEGORY_LABELS: Record<GameChangerCategory, string> = {
  disruption: 'Disruption',
  tutor: 'Tutor',
  resourceAdvantage: 'Resource advantage',
  permanentFastMana: 'Fast mana',
  comboPiece: 'Combo piece',
};

const BRACKET_LABELS: Record<BracketCheck['lowestBracket'], string> = {
  1: 'Bracket 1 or 2',
  3: 'Bracket 3',
  4: 'Bracket 4',
  5: 'Bracket 5',
};

const BRACKET_NAMES: Record<BracketCheck['lowestBracket'], string> = {
  1: 'Exhibition or Battlecruiser',
  3: 'Clash',
  4: 'High-Power',
  5: 'Unlimited',
};

function reason(check: BracketCheck): string {
  const count = check.gameChangers.length;
  const changers = `${count} Game Changer${count === 1 ? '' : 's'}`;
  switch (check.lowestBracket) {
    case 1:
      return 'No Game Changers, so its cards fit the lowest brackets.';
    case 3:
      return `${changers}, none of them fast mana, and no known two-card combo.`;
    case 4:
      if (check.twoCardCombos.length > 0) return 'It has a two-card combo, which Brackets 1 to 3 don\'t allow.';
      if (check.fastManaCount > 0) return `${changers}, ${check.fastManaCount} of them fast mana, which Bracket 3 doesn't allow.`;
      return `${changers}, more than the 3 that Bracket 3 allows.`;
    case 5:
      return check.gameChangers.length > 6
        ? `${changers}, more than the 6 that Bracket 4 allows.`
        : `${check.fastManaCount} fast mana Game Changers, more than the 3 that Bracket 4 allows.`;
  }
}

/**
 * Lowest Commander Bracket a deck's cards allow, with the Game Changers that
 * set it. Card limits only: intent rules (extra turns, land denial) are noted.
 */
export function BracketCheckPanel({ check }: { check: BracketCheck }) {
  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 p-4 space-y-3">
      <div>
        <div className="text-xs text-gray-400">Lowest bracket its cards allow</div>
        <div className="mt-1 flex items-baseline gap-2 flex-wrap">
          <span className="text-2xl font-semibold text-white">{BRACKET_LABELS[check.lowestBracket]}</span>
          <span className="text-sm text-gray-400">{BRACKET_NAMES[check.lowestBracket]}</span>
        </div>
        <p className="mt-1 text-sm text-gray-300">{reason(check)}</p>
      </div>

      {check.gameChangers.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Game Changers in this deck">
          {check.gameChangers.map((hit) => (
            <li
              key={hit.name}
              className="px-2 py-0.5 text-xs rounded-full bg-gray-700 text-gray-200 border border-gray-600"
            >
              {hit.name} <span className="text-gray-400">· {CATEGORY_LABELS[hit.category]}</span>
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-gray-500">
        Based on the December 14, 2026 Game Changers list. Extra turns, mass land denial and most
        combos depend on how the deck is built, so check those yourself.
      </p>
    </div>
  );
}
