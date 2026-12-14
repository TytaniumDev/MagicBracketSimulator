import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { BracketCheck } from '@shared/types/deck';
import { BracketCheckPanel } from './BracketCheckPanel';

const check = (overrides: Partial<BracketCheck>): BracketCheck => ({
  gameChangers: [],
  fastManaCount: 0,
  twoCardCombos: [],
  lowestBracket: 1,
  ...overrides,
});

describe('BracketCheckPanel', () => {
  it('shows Bracket 1 or 2 for a deck with no Game Changers', () => {
    render(<BracketCheckPanel check={check({})} />);
    expect(screen.getByText('Bracket 1 or 2')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('lists each Game Changer with its category', () => {
    render(
      <BracketCheckPanel
        check={check({
          lowestBracket: 3,
          gameChangers: [
            { name: 'Cyclonic Rift', category: 'disruption' },
            { name: 'Demonic Tutor', category: 'tutor' },
          ],
        })}
      />,
    );
    expect(screen.getByText('Bracket 3')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText(/2 Game Changers, none of them fast mana/)).toBeInTheDocument();
  });

  it('explains when fast mana sets the bracket', () => {
    render(
      <BracketCheckPanel
        check={check({
          lowestBracket: 4,
          fastManaCount: 1,
          gameChangers: [{ name: 'Ancient Tomb', category: 'permanentFastMana' }],
        })}
      />,
    );
    expect(screen.getByText('Bracket 4')).toBeInTheDocument();
    expect(screen.getByText(/1 of them fast mana, which Bracket 3 doesn't allow/)).toBeInTheDocument();
  });

  it('explains when a two-card combo sets the bracket', () => {
    render(
      <BracketCheckPanel
        check={check({
          lowestBracket: 4,
          twoCardCombos: [["Thassa's Oracle", 'Demonic Consultation']],
          gameChangers: [
            { name: 'Demonic Consultation', category: 'tutor' },
            { name: "Thassa's Oracle", category: 'comboPiece' },
          ],
        })}
      />,
    );
    expect(screen.getByText(/two-card combo/)).toBeInTheDocument();
  });
});
