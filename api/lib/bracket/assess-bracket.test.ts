/**
 * Tests for assess-bracket.ts.
 *
 * Run with: npx tsx lib/bracket/assess-bracket.test.ts
 */

import type { DeckCard } from '@shared/types/deck';
import { assessBracket } from './assess-bracket';
import { GAME_CHANGERS } from './game-changers';

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

function test(name: string, fn: () => void) {
  try {
    fn();
    results.push({ name, passed: true });
    console.log(`✓ ${name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ name, passed: false, error: message });
    console.log(`✗ ${name}`);
    console.log(`  Error: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message}: expected ${e}, got ${a}`);
}

const deck = (...names: string[]): DeckCard[] => names.map((name) => ({ quantity: 1, name }));

test('a deck with no Game Changers fits Bracket 1 or 2', () => {
  const check = assessBracket(deck('Sol Ring', 'Arcane Signet', 'Command Tower'));
  assertEqual(check.gameChangers, [], 'no Game Changers');
  assertEqual(check.lowestBracket, 1, 'bracket');
});

test('Sol Ring and cards taken off the list are not Game Changers', () => {
  const check = assessBracket(deck('Sol Ring', 'Consecrated Sphinx', 'Biorhythm', 'Coalition Victory', 'Panoptic Mirror'));
  assertEqual(check.gameChangers.length, 0, 'none found');
  assertEqual(check.lowestBracket, 1, 'bracket');
});

test('up to three Game Changers without fast mana fit Bracket 3', () => {
  const check = assessBracket(deck('Rhystic Study', 'Demonic Tutor', 'Cyclonic Rift', 'Sol Ring'));
  assertEqual(check.gameChangers.map((g) => g.name), ['Cyclonic Rift', 'Demonic Tutor', 'Rhystic Study'], 'found in list order');
  assertEqual(check.gameChangers.map((g) => g.category), ['disruption', 'tutor', 'resourceAdvantage'], 'categories');
  assertEqual(check.lowestBracket, 3, 'bracket');
});

test('a single Permanent Fast Mana Game Changer moves the deck to Bracket 4', () => {
  const check = assessBracket(deck('Ancient Tomb'));
  assertEqual(check.fastManaCount, 1, 'fast mana');
  assertEqual(check.lowestBracket, 4, 'bracket');
});

test('a fourth Game Changer moves the deck to Bracket 4', () => {
  const check = assessBracket(deck('Rhystic Study', 'Demonic Tutor', 'Cyclonic Rift', 'Smothering Tithe'));
  assertEqual(check.lowestBracket, 4, 'bracket');
});

test('six Game Changers with three fast mana still fit Bracket 4', () => {
  const check = assessBracket(deck('Ancient Tomb', 'Chrome Mox', 'Mox Diamond', 'Rhystic Study', 'Demonic Tutor', 'Cyclonic Rift'));
  assertEqual(check.fastManaCount, 3, 'fast mana');
  assertEqual(check.lowestBracket, 4, 'bracket');
});

test('a seventh Game Changer moves the deck to Bracket 5', () => {
  const check = assessBracket(
    deck('Rhystic Study', 'Demonic Tutor', 'Cyclonic Rift', 'Smothering Tithe', 'Necropotence', 'Entomb', 'Mana Drain'),
  );
  assertEqual(check.lowestBracket, 5, 'bracket');
});

test('a fourth fast mana Game Changer moves the deck to Bracket 5', () => {
  const check = assessBracket(deck('Ancient Tomb', 'Chrome Mox', 'Mox Diamond', 'Mox Opal'));
  assertEqual(check.lowestBracket, 5, 'bracket');
});

test("Thassa's Oracle with Demonic Consultation is a two-card combo, so at least Bracket 4", () => {
  const check = assessBracket(deck("Thassa's Oracle", 'Demonic Consultation'));
  assertEqual(check.twoCardCombos, [["Thassa's Oracle", 'Demonic Consultation']], 'combo');
  assertEqual(check.lowestBracket, 4, 'bracket');
});

test("Thassa's Oracle alone is a Game Changer, not a combo", () => {
  const check = assessBracket(deck("Thassa's Oracle"));
  assertEqual(check.twoCardCombos, [], 'no combo');
  assertEqual(check.lowestBracket, 3, 'bracket');
});

test('names match despite case, curly apostrophes and back faces', () => {
  const check = assessBracket(deck('lion’s eye diamond', "Tergrid, God of Fright // Tergrid's Lantern", 'GRISELBRAND'));
  assertEqual(check.gameChangers.map((g) => g.name), ['Tergrid, God of Fright', 'Griselbrand', "Lion's Eye Diamond"], 'matched');
});

test('a card listed twice counts once', () => {
  const check = assessBracket([...deck('Demonic Tutor'), { quantity: 2, name: 'Demonic Tutor' }]);
  assertEqual(check.gameChangers.length, 1, 'count');
});

test('the list matches the December 14, 2026 update', () => {
  const sizes = Object.fromEntries(Object.entries(GAME_CHANGERS).map(([k, v]) => [k, v.length]));
  assertEqual(sizes, { disruption: 17, tutor: 15, resourceAdvantage: 11, permanentFastMana: 12, comboPiece: 4 }, 'category sizes');
  const all = Object.values(GAME_CHANGERS).flat();
  assertEqual(new Set(all).size, all.length, 'no card in two categories');
});

const passed = results.filter((r) => r.passed).length;
const failed = results.length - passed;
console.log(`\nPassed: ${passed}/${results.length}`);
console.log(`Failed: ${failed}/${results.length}`);
if (failed > 0) process.exit(1);
