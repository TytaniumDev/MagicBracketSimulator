/**
 * The Commander Game Changers list, grouped as in the Commander Brackets beta
 * update of December 14, 2026:
 * https://magic.wizards.com/en/news/announcements/commander-brackets-beta-update-december-14-2026
 *
 * When Wizards updates the list, change it here; the bracket check and its
 * tests read only this file.
 */
import type { GameChangerCategory } from '@shared/types/deck';

export const GAME_CHANGERS: Record<GameChangerCategory, readonly string[]> = {
  disruption: [
    'Aura Shards',
    'Braids, Cabal Minion',
    'Cyclonic Rift',
    'Drannith Magistrate',
    'Farewell',
    'Fierce Guardianship',
    'Force of Will',
    'Glacial Chasm',
    'Grand Arbiter Augustin IV',
    'Humility',
    'Narset, Parter of Veils',
    'Notion Thief',
    'Opposition Agent',
    'Orcish Bowmasters',
    "Teferi's Protection",
    'Tergrid, God of Fright',
    'The Tabernacle at Pendrell Vale',
  ],
  tutor: [
    'Crop Rotation',
    'Demonic Consultation',
    'Demonic Tutor',
    'Enlightened Tutor',
    'Entomb',
    'Gamble',
    'Gifts Ungiven',
    'Imperial Seal',
    'Intuition',
    'Mystical Tutor',
    'Natural Order',
    'Survival of the Fittest',
    'Tainted Pact',
    'Vampiric Tutor',
    'Worldly Tutor',
  ],
  resourceAdvantage: [
    "Bolas's Citadel",
    'Field of the Dead',
    'Griselbrand',
    "Jeska's Will",
    'Mana Drain',
    'Necropotence',
    'Rhystic Study',
    'Seedborn Muse',
    'Smothering Tithe',
    'Sylvan Primordial',
    'The One Ring',
  ],
  permanentFastMana: [
    'Ancient Tomb',
    'Chrome Mox',
    "Gaea's Cradle",
    'Gemstone Caverns',
    'Grim Monolith',
    "Lion's Eye Diamond",
    'Mana Vault',
    "Mishra's Workshop",
    'Mox Amber',
    'Mox Diamond',
    'Mox Opal',
    "Serra's Sanctum",
  ],
  comboPiece: ['Ad Nauseam', 'Displacer Kitten', "Thassa's Oracle", 'Underworld Breach'],
};

/**
 * Two-card combos the bracket check can spot by name. Brackets 1 to 3 allow
 * none; this is not a full combo finder, only the pairs the update calls out.
 */
export const KNOWN_TWO_CARD_COMBOS: readonly (readonly [string, string])[] = [
  ["Thassa's Oracle", 'Demonic Consultation'],
  ["Thassa's Oracle", 'Tainted Pact'],
];

/**
 * Lower-cases a card name and evens out the ways decklists spell it, so
 * "Lion’s Eye Diamond" and "Tergrid, God of Fright // Tergrid's Lantern"
 * match their list entries.
 */
export function normalizeCardName(name: string): string {
  return name.split(' // ')[0].replace(/[‘’]/g, "'").trim().toLowerCase();
}
