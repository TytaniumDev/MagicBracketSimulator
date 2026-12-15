/**
 * Firestore-backed unified deck store (precons + user decks).
 * Same schema for all decks; isPrecon and ownerId distinguish them.
 */
import { Timestamp } from '@google-cloud/firestore';
import { getFirestore } from './firestore-client';
import type { DeckSummary } from './rating-store';

const firestore = getFirestore();

const decksCollection = firestore.collection('decks');

export interface DeckDoc {
  id: string;
  name: string;
  filename: string;
  dck: string;
  primaryCommander?: string | null;
  colorIdentity?: string[];
  isPrecon: boolean;
  link?: string | null;
  ownerId: string | null;
  ownerEmail?: string | null;
  createdAt: FirebaseFirestore.Timestamp;
  setName?: string | null;
  releasedAt?: string | null;
  archidektId?: number | null;
  archidektUpdatedAt?: string | null;
  /** Set by aggregation once the deck has rated games. */
  summary?: DeckSummary | null;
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
  filename: string;
  dck: string;
  primaryCommander?: string | null;
  colorIdentity?: string[];
  isPrecon: boolean;
  link?: string | null;
  ownerId: string | null;
  ownerEmail?: string | null;
}

function docToDeck(doc: FirebaseFirestore.DocumentSnapshot): DeckDoc | null {
  if (!doc.exists) return null;
  const data = doc.data()!;
  return {
    id: doc.id,
    name: data.name,
    filename: data.filename,
    dck: data.dck,
    primaryCommander: data.primaryCommander,
    colorIdentity: data.colorIdentity,
    isPrecon: data.isPrecon === true,
    link: data.link ?? null,
    ownerId: data.ownerId ?? null,
    ownerEmail: data.ownerEmail ?? null,
    createdAt: data.createdAt,
    setName: data.setName ?? null,
    releasedAt: data.releasedAt ?? null,
    archidektId: data.archidektId ?? null,
    archidektUpdatedAt: data.archidektUpdatedAt ?? null,
    summary: data.summary ?? null,
  };
}

/**
 * List all decks (precons + every user's submissions)
 */
export async function listAllDecks(): Promise<DeckListItem[]> {
  const snapshot = await decksCollection
    .orderBy('isPrecon', 'desc')
    .orderBy('name')
    .select('name', 'filename', 'primaryCommander', 'colorIdentity', 'isPrecon', 'link', 'ownerId', 'ownerEmail', 'createdAt', 'setName', 'releasedAt', 'archidektId', 'summary')
    .get();

  return snapshot.docs
    .filter((doc) => doc.exists)
    .map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        name: data.name,
        filename: data.filename,
        primaryCommander: data.primaryCommander ?? null,
        colorIdentity: data.colorIdentity,
        isPrecon: data.isPrecon === true,
        link: data.link ?? null,
        ownerId: data.ownerId ?? null,
        ownerEmail: data.ownerEmail ?? null,
        createdAt: data.createdAt?.toDate?.()?.toISOString() ?? new Date().toISOString(),
        setName: data.setName ?? null,
        releasedAt: data.releasedAt ?? null,
        archidektId: data.archidektId ?? null,
        summary: data.summary ?? null,
      };
    });
}

/**
 * What the Archidekt sync needs to diff existing precons against Archidekt.
 */
export async function listPreconSyncState(): Promise<{
  id: string;
  archidektId: number | null;
  archidektUpdatedAt: string | null;
  releasedAt: string | null;
}[]> {
  const snapshot = await decksCollection
    .where('isPrecon', '==', true)
    .select('archidektId', 'archidektUpdatedAt', 'releasedAt')
    .get();

  return snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      archidektId: data.archidektId ?? null,
      archidektUpdatedAt: data.archidektUpdatedAt ?? null,
      releasedAt: data.releasedAt ?? null,
    };
  });
}

/**
 * Get a deck by ID (doc id)
 */
export async function getDeck(id: string): Promise<DeckDoc | null> {
  const doc = await decksCollection.doc(id).get();
  return docToDeck(doc);
}

/**
 * Read deck content for resolver (name, dck)
 */
export async function readDeckContent(id: string): Promise<{ name: string; dck: string } | null> {
  const deck = await getDeck(id);
  if (!deck) return null;
  return { name: deck.name, dck: deck.dck };
}

/**
 * Create a deck (user deck - precons are seeded)
 */
export async function createDeck(input: CreateDeckInput): Promise<DeckDoc> {
  const docRef = decksCollection.doc();
  const now = Timestamp.now();

  const doc: DeckDoc = {
    id: docRef.id,
    name: input.name,
    filename: input.filename,
    dck: input.dck,
    primaryCommander: input.primaryCommander,
    colorIdentity: input.colorIdentity,
    isPrecon: input.isPrecon,
    link: input.link ?? null,
    ownerId: input.ownerId,
    ownerEmail: input.ownerEmail ?? null,
    createdAt: now,
  };

  await docRef.set({
    id: docRef.id,
    name: input.name,
    filename: input.filename,
    dck: input.dck,
    primaryCommander: input.primaryCommander ?? null,
    colorIdentity: input.colorIdentity ?? null,
    isPrecon: input.isPrecon,
    link: input.link ?? null,
    ownerId: input.ownerId,
    ownerEmail: input.ownerEmail ?? null,
    createdAt: now,
  });

  return doc;
}

/**
 * Upsert a precon deck (for Archidekt sync).
 * Uses the precon ID as the Firestore document ID.
 */
export async function upsertPrecon(input: {
  id: string;
  name: string;
  filename: string;
  dck: string;
  primaryCommander?: string | null;
  colorIdentity?: string[];
  link?: string | null;
  setName?: string | null;
  releasedAt?: string | null;
  archidektId?: number | null;
  archidektUpdatedAt?: string | null;
}): Promise<void> {
  const docRef = decksCollection.doc(input.id);
  await docRef.set({
    id: input.id,
    name: input.name,
    filename: input.filename,
    dck: input.dck,
    primaryCommander: input.primaryCommander ?? null,
    colorIdentity: input.colorIdentity ?? null,
    isPrecon: true,
    link: input.link ?? null,
    ownerId: null,
    ownerEmail: null,
    setName: input.setName ?? null,
    releasedAt: input.releasedAt ?? null,
    archidektId: input.archidektId ?? null,
    archidektUpdatedAt: input.archidektUpdatedAt ?? null,
    createdAt: Timestamp.now(),
  }, { merge: true });
}

/**
 * Delete a deck. Only owner can delete. Precons (ownerId null) cannot be deleted.
 */
export async function deleteDeck(id: string, userId: string): Promise<boolean> {
  const deck = await getDeck(id);
  if (!deck) return false;
  if (deck.ownerId !== userId) {
    throw new Error('Only the deck owner can delete this deck');
  }

  await decksCollection.doc(id).delete();
  return true;
}

/**
 * Delete a precon deck by ID (for sync cleanup).
 */
export async function deletePrecon(id: string): Promise<void> {
  await decksCollection.doc(id).delete();
}

/**
 * Delete many precon decks by ID in batched writes (for sync cleanup).
 * Chunks at the Firestore 500-write batch limit.
 */
export async function deletePrecons(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const CHUNK = 500;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const batch = firestore.batch();
    for (const id of ids.slice(i, i + CHUNK)) {
      batch.delete(decksCollection.doc(id));
    }
    await batch.commit();
  }
}
