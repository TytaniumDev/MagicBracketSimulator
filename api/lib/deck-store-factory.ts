/**
 * Deck store factory: delegates to Firestore when GOOGLE_CLOUD_PROJECT is set,
 * otherwise to SQLite (precons) + filesystem (saved-decks).
 */
import { listSavedDecks, readSavedDeckContent, saveDeck, deleteSavedDeck, parseCommanderFromContent } from './saved-decks';
import { slugify } from './saved-decks';
import { getColorIdentityByKey } from './deck-metadata';
import * as firestoreDecks from './firestore-decks';
import { lruTouch, lruEvictIfFull } from './lru';
import { normalizeDckForForge } from './forge-card-name';
import type { DeckSummary } from './rating-store';
import { listDeckSummaries } from './rating-store-sqlite';

import { USE_FIRESTORE, isGcpMode } from './env';
import * as Sentry from '@sentry/nextjs';

// Log mode detection at startup
console.log(`[Deck Store] Running in ${USE_FIRESTORE ? 'GCP' : 'LOCAL'} mode`);
if (USE_FIRESTORE) {
  console.log(`[Deck Store] Project: ${process.env.GOOGLE_CLOUD_PROJECT}`);
  console.log(`[Deck Store] Using: Firestore`);
} else {
  console.log(`[Deck Store] Using: Filesystem (precons + saved-decks)`);
}

export interface DeckListItem {
  id: string;
  name: string;
  filename: string;
  primaryCommander?: string | null;
  colorIdentity?: string[];
  isPrecon: boolean;
  link?: string | null;
  ownerId: string | null;
  ownerEmail?: string | null;
  createdAt: string;
  setName?: string | null;
  /** Precon release date (YYYY-MM-DD); null for user decks. */
  releasedAt?: string | null;
  archidektId?: number | null;
  /** Win stats, once the deck has rated games. */
  summary?: DeckSummary | null;
}

export interface CreateDeckInput {
  name: string;
  dck: string;
  link?: string | null;
  ownerId: string;
  ownerEmail: string;
  colorIdentity?: string[];
}

export { isGcpMode };

interface PreconRow {
  id: string;
  archidekt_id: number | null;
  name: string;
  set_name: string | null;
  filename: string;
  primary_commander: string | null;
  color_identity: string | null;
  dck: string;
  link: string | null;
  released_at: string | null;
}

function listPreconsFromSqlite(): DeckListItem[] {
  const { getDb } = require('./db') as { getDb: () => import('better-sqlite3').Database };
  const db = getDb();
  const rows = db.prepare('SELECT id, archidekt_id, name, set_name, filename, primary_commander, color_identity, link, released_at FROM precons ORDER BY name').all() as PreconRow[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    filename: r.filename,
    primaryCommander: r.primary_commander,
    colorIdentity: r.color_identity ? JSON.parse(r.color_identity) : getColorIdentityByKey(r.id),
    isPrecon: true,
    link: r.link,
    ownerId: null,
    ownerEmail: null,
    createdAt: '',
    setName: r.set_name,
    releasedAt: r.released_at,
    archidektId: r.archidekt_id,
  }));
}

function readPreconFromSqlite(id: string): { name: string; dck: string } | null {
  const { getDb } = require('./db') as { getDb: () => import('better-sqlite3').Database };
  const db = getDb();
  const row = db.prepare('SELECT name, dck FROM precons WHERE id = ?').get(id) as { name: string; dck: string } | undefined;
  if (row) return row;
  // Fallback: try matching by name (for legacy IDs)
  const byName = db.prepare('SELECT name, dck FROM precons WHERE LOWER(REPLACE(name, \' \', \'-\')) = LOWER(?)').get(id) as { name: string; dck: string } | undefined;
  return byName ?? null;
}

export async function listAllDecks(): Promise<DeckListItem[]> {
  if (USE_FIRESTORE) {
    return firestoreDecks.listAllDecks();
  }

  const preconItems = listPreconsFromSqlite();
  const saved = listSavedDecks();

  const savedItems: DeckListItem[] = saved.map((s) => ({
    id: s.filename,
    name: s.name,
    filename: s.filename,
    primaryCommander: s.primaryCommander,
    colorIdentity: getColorIdentityByKey(s.filename),
    isPrecon: false,
    link: null,
    ownerId: null,
    ownerEmail: null,
    createdAt: '',
  }));

  const summaries = listDeckSummaries();
  return [...preconItems, ...savedItems]
    .map((deck) => ({ ...deck, summary: summaries.get(deck.id) ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Deck name and .dck content, with card names Forge can load. */
export async function readDeckContent(id: string): Promise<{ name: string; dck: string } | null> {
  const content = await readStoredDeckContent(id);
  return content && { ...content, dck: normalizeDckForForge(content.dck) };
}

async function readStoredDeckContent(id: string): Promise<{ name: string; dck: string } | null> {
  if (USE_FIRESTORE) {
    return firestoreDecks.readDeckContent(id);
  }

  // Try precons from SQLite first
  const precon = readPreconFromSqlite(id);
  if (precon) return precon;

  return readSavedDeckContent(id);
}

export async function createDeck(input: CreateDeckInput): Promise<DeckListItem> {
  if (USE_FIRESTORE) {
    // The deck list reads the commander from this field, not from the .dck.
    const primaryCommander = parseCommanderFromContent(input.dck) ?? null;
    const baseFilename = slugify(input.name) || 'deck';
    let filename = `${baseFilename}.dck`;
    const decks = await firestoreDecks.listAllDecks();
    const existing = decks.filter((d) => d.filename === filename || d.id.startsWith(baseFilename));
    if (existing.length > 0) {
      let counter = 1;
      while (decks.some((d) => d.filename === filename)) {
        filename = `${baseFilename}-${counter}.dck`;
        counter++;
      }
    }

    const deck = await firestoreDecks.createDeck({
      name: input.name,
      filename,
      dck: input.dck,
      primaryCommander,
      isPrecon: false,
      link: input.link ?? null,
      ownerId: input.ownerId,
      ownerEmail: input.ownerEmail,
      colorIdentity: input.colorIdentity,
    });

    return {
      id: deck.id,
      name: deck.name,
      filename: deck.filename,
      primaryCommander,
      colorIdentity: deck.colorIdentity,
      isPrecon: false,
      link: deck.link,
      ownerId: deck.ownerId,
      ownerEmail: deck.ownerEmail,
      createdAt: deck.createdAt?.toDate?.()?.toISOString() ?? new Date().toISOString(),
    };
  }

  const saved = saveDeck(input.name, input.dck);
  return {
    id: saved.filename,
    name: saved.name,
    filename: saved.filename,
    primaryCommander: saved.primaryCommander,
    isPrecon: false,
    link: null,
    ownerId: null,
    ownerEmail: null,
    createdAt: '',
  };
}

// In-memory cache for getDeckById — deck data rarely changes and is read on
// every GET /api/jobs/:id, so caching eliminates repeated Firestore reads.
const deckByIdCache = new Map<string, { item: DeckListItem | null; ts: number }>();
const DECK_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const DECK_CACHE_MAX_SIZE = 500;

export async function getDeckById(id: string): Promise<DeckListItem | null> {
  const cached = lruTouch(deckByIdCache, id);
  if (cached && Date.now() - cached.ts < DECK_CACHE_TTL_MS) {
    return cached.item;
  }

  // Set a placeholder before the async read so that a concurrent deleteDeck()
  // can remove it, signaling that the result we're about to get is stale.
  deckByIdCache.set(id, { item: null, ts: 0 });

  let item: DeckListItem | null;

  if (USE_FIRESTORE) {
    const deck = await firestoreDecks.getDeck(id);
    if (!deck) {
      item = null;
    } else {
      item = {
        id: deck.id,
        name: deck.name,
        filename: deck.filename,
        primaryCommander: deck.primaryCommander ?? null,
        colorIdentity: deck.colorIdentity,
        isPrecon: deck.isPrecon,
        link: deck.link,
        ownerId: deck.ownerId,
        ownerEmail: deck.ownerEmail,
        createdAt: deck.createdAt?.toDate?.()?.toISOString() ?? '',
        setName: deck.setName ?? null,
        releasedAt: deck.releasedAt ?? null,
        archidektId: deck.archidektId ?? null,
        summary: deck.summary ?? null,
      };
    }
  } else {
    const all = await listAllDecks();
    item = all.find((d) => d.id === id) ?? null;
  }

  // If the placeholder was removed during the await (by a concurrent
  // deleteDeck call), the result is stale — don't cache it.
  if (!deckByIdCache.has(id)) {
    return item;
  }

  // Evict least-recently-used entries if at capacity. lruTouch above
  // ensures that frequently-read decks bubble to the end and are not
  // evicted before never-read entries.
  lruEvictIfFull(deckByIdCache, DECK_CACHE_MAX_SIZE);
  deckByIdCache.set(id, { item, ts: Date.now() });
  return item;
}

export async function deleteDeck(id: string, userId: string): Promise<boolean> {
  deckByIdCache.delete(id);
  if (USE_FIRESTORE) {
    return firestoreDecks.deleteDeck(id, userId);
  }

  // Cannot delete precons
  const precon = readPreconFromSqlite(id);
  if (precon) return false;

  try {
    return deleteSavedDeck(id);
  } catch (err) {
    Sentry.captureException(err, { tags: { component: 'deck-delete' } });
    return false;
  }
}
