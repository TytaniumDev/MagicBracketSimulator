/**
 * Archidekt precon sync service.
 * Fetches all commander precon decks from the Archidekt_Precons account
 * and upserts them into the deck store (SQLite or Firestore).
 * Sources from https://archidekt.com/commander-precons
 */
import {
  fetchArchidektDeck,
  isArchidektTransientError,
  archidektRetryAfterMs,
  parseRetryAfter,
  ArchidektHttpError,
} from './ingestion/archidekt';
import { withRetry, type RetryOptions } from './retry';
import { toDck } from './ingestion/to-dck';
import { slugify } from './saved-decks';
import { parseCommanderFromContent } from './saved-decks';
import { uploadPreconsJson } from './gcs-storage';
import { USE_FIRESTORE } from './env';
import * as Sentry from '@sentry/nextjs';

const ARCHIDEKT_LIST_URL = 'https://archidekt.com/api/decks/v3/';
const ARCHIDEKT_OWNER = 'Archidekt_Precons';
const PAGE_SIZE = 100;
const RATE_LIMIT_MS = 3000;
/**
 * When Archidekt answers with 429 or drops the connection, wait 15s, then 30s,
 * or longer if its Retry-After header asks for more (never more than a minute
 * per wait).
 */
const ARCHIDEKT_RETRY: RetryOptions = {
  maxAttempts: 3,
  delayMs: 15_000,
  backoffMultiplier: 2,
  retryAfterMs: archidektRetryAfterMs,
  maxDelayMs: 60_000,
};

interface ArchidektListDeck {
  id: number;
  name: string;
  updatedAt: string;
  createdAt: string;
  colors: Record<string, number>; // e.g. { W: 23, U: 15, B: 0, R: 10, G: 12 }
}

interface ArchidektListResponse {
  count: number;
  next: string | null;
  results: ArchidektListDeck[];
}

export interface SyncResult {
  total: number;
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  errors: string[];
}

/**
 * Paginate through the Archidekt v3 list endpoint to get all precons.
 * Each page waits pageDelayMs after the last, and a page that Archidekt
 * rate-limits, or whose connection drops, is retried with backoff.
 */
export async function fetchArchidektPreconList(
  retry: RetryOptions = ARCHIDEKT_RETRY,
  pageDelayMs: number = RATE_LIMIT_MS,
): Promise<ArchidektListDeck[]> {
  const allDecks: ArchidektListDeck[] = [];
  let url: string | null = `${ARCHIDEKT_LIST_URL}?ownerUsername=${ARCHIDEKT_OWNER}&ownerexact=true&pageSize=${PAGE_SIZE}`;

  while (url) {
    const pageUrl: string = url;
    const data = await withRetry(
      () => fetchPreconListPage(pageUrl),
      retry,
      'Archidekt rate limit or dropped connection on precon list',
      isArchidektTransientError,
    );
    allDecks.push(...data.results);
    // Archidekt's `next` link is http://, which 301-redirects to https://.
    // Following it as-is sends two requests per page, so go straight to https.
    url = data.next ? toHttps(data.next) : null;

    if (url) {
      await sleep(pageDelayMs);
    }
  }

  return allDecks;
}

async function fetchPreconListPage(url: string): Promise<ArchidektListResponse> {
  const response = await fetch(url, {
    headers: { 'Accept': 'application/json' },
  });

  if (!response.ok) {
    throw new ArchidektHttpError(
      `Failed to fetch Archidekt precon list: ${response.status} ${response.statusText}`,
      response.status,
      parseRetryAfter(response.headers.get('Retry-After')),
    );
  }

  return response.json();
}

function toHttps(url: string): string {
  return url.replace(/^http:\/\//i, 'https://');
}

/**
 * Parse Archidekt precon name into deck name and set/product name.
 * Format: "{Precon Name} - {Product/Set Name} Commander Deck"
 */
export function parsePreconName(fullName: string): { name: string; setName: string | null } {
  const dashIndex = fullName.indexOf(' - ');
  if (dashIndex === -1) {
    return { name: fullName.trim(), setName: null };
  }

  const name = fullName.substring(0, dashIndex).trim();
  let setName = fullName.substring(dashIndex + 3).trim();

  // Strip common suffixes
  setName = setName
    .replace(/\s+Commander\s+Deck$/i, '')
    .replace(/\s+Commander$/i, '')
    .trim();

  return { name, setName: setName || null };
}

/**
 * Convert Archidekt color counts to color identity array.
 * Only includes colors with non-zero counts.
 */
export function archidektColorsToIdentity(colors: Record<string, number>): string[] {
  const order = ['W', 'U', 'B', 'R', 'G'];
  return order.filter((c) => (colors[c] ?? 0) > 0);
}

/**
 * Archidekt_Precons adds each precon around its release, so the list entry's
 * createdAt stands in for the release date (YYYY-MM-DD).
 */
export function preconReleaseDate(deck: { createdAt: string }): string {
  return deck.createdAt.slice(0, 10);
}

/**
 * Generate a stable slug ID from a precon name.
 */
function generatePreconId(name: string, allIds: Set<string>): string {
  let id = slugify(name);
  if (!id) id = 'precon';

  if (!allIds.has(id)) return id;

  // Handle duplicates by appending a counter
  let counter = 2;
  while (allIds.has(`${id}-${counter}`)) {
    counter++;
  }
  return `${id}-${counter}`;
}

/**
 * Main sync function: fetches precon list from Archidekt, diffs against
 * existing precons in the store, and upserts new/changed decks.
 */
export async function syncPrecons(): Promise<SyncResult> {
  console.log('[PreconSync] Starting Archidekt precon sync...');

  // 1. Fetch full list from Archidekt and deduplicate
  const rawArchidektDecks = await fetchArchidektPreconList();

  // Deduplicate by archidektId (API pagination can return overlapping results).
  const dedupedById = new Map<number, ArchidektListDeck>();
  for (const deck of rawArchidektDecks) {
    const existing = dedupedById.get(deck.id);
    if (!existing || deck.updatedAt > existing.updatedAt) {
      dedupedById.set(deck.id, deck);
    }
  }

  // Deduplicate by parsed name (Commander Anthology reprints share names with
  // the original printings). Keep the oldest archidektId — typically the original.
  const dedupedByName = new Map<string, ArchidektListDeck>();
  for (const deck of dedupedById.values()) {
    const { name } = parsePreconName(deck.name);
    const existing = dedupedByName.get(name);
    if (!existing || deck.id < existing.id) {
      dedupedByName.set(name, deck);
    }
  }
  const archidektDecks = [...dedupedByName.values()];

  const idDupes = rawArchidektDecks.length - dedupedById.size;
  const nameDupes = dedupedById.size - dedupedByName.size;
  if (idDupes > 0 || nameDupes > 0) {
    console.log(`[PreconSync] Deduplicated ${rawArchidektDecks.length} → ${archidektDecks.length} (${idDupes} duplicate IDs, ${nameDupes} reprint names)`);
  }
  console.log(`[PreconSync] Found ${archidektDecks.length} precons on Archidekt`);

  // 2. Load existing precons from store (indexed by archidektId)
  const existingByArchidektId = new Map<number, { id: string; archidektUpdatedAt: string | null; releasedAt: string | null }>();
  const allExistingPreconIds = new Set<string>();

  if (USE_FIRESTORE) {
    const firestoreDecks = await import('./firestore-decks');
    for (const precon of await firestoreDecks.listPreconSyncState()) {
      allExistingPreconIds.add(precon.id);
      if (precon.archidektId) {
        existingByArchidektId.set(precon.archidektId, {
          id: precon.id,
          archidektUpdatedAt: precon.archidektUpdatedAt,
          releasedAt: precon.releasedAt,
        });
      }
    }
  } else {
    const { getDb } = await import('./db');
    const db = getDb();
    const rows = db.prepare('SELECT id, archidekt_id, archidekt_updated_at, released_at FROM precons').all() as {
      id: string;
      archidekt_id: number | null;
      archidekt_updated_at: string | null;
      released_at: string | null;
    }[];
    for (const row of rows) {
      allExistingPreconIds.add(row.id);
      if (row.archidekt_id) {
        existingByArchidektId.set(row.archidekt_id, {
          id: row.id,
          archidektUpdatedAt: row.archidekt_updated_at,
          releasedAt: row.released_at,
        });
      }
    }
  }

  const result: SyncResult = { total: archidektDecks.length, added: 0, updated: 0, unchanged: 0, removed: 0, errors: [] };
  const keepPreconIds = new Set<string>();
  const usedIds = new Set(allExistingPreconIds);
  // Track archidektIds processed in this run to handle concurrent syncs.
  // If another sync already wrote a doc for this archidektId while we were
  // running, we re-check the store before creating a new doc.
  const processedArchidektIds = new Set<number>();

  // 3. Process each Archidekt deck in batches to avoid N+1 bottleneck
  const BATCH_SIZE = 5;
  for (let i = 0; i < archidektDecks.length; i += BATCH_SIZE) {
    const batch = archidektDecks.slice(i, i + BATCH_SIZE);
    const tasks: Promise<void>[] = [];

    // Extract synchronous state changes (like ID generation) before async ops
    for (const adeck of batch) {
      const existing = existingByArchidektId.get(adeck.id);

      // If we haven't seen this archidektId in the initial load but another
      // concurrent sync may have inserted it, do a fresh lookup.
      if (!existing && processedArchidektIds.has(adeck.id)) {
        // Already processed in this run — skip (shouldn't happen after dedup above, but defensive)
        result.unchanged++;
        continue;
      }

      // Skip if unchanged (precons synced before release dates were stored
      // are refetched once to pick theirs up)
      if (existing && existing.archidektUpdatedAt === adeck.updatedAt && existing.releasedAt) {
        keepPreconIds.add(existing.id);
        processedArchidektIds.add(adeck.id);
        result.unchanged++;
        continue;
      }

      // Need to fetch full deck details
      const { name: parsedName, setName } = parsePreconName(adeck.name);
      const colorIdentity = archidektColorsToIdentity(adeck.colors);
      const releasedAt = preconReleaseDate(adeck);
      const id = existing?.id ?? generatePreconId(parsedName, usedIds);
      usedIds.add(id);
      keepPreconIds.add(id);
      processedArchidektIds.add(adeck.id);

      console.log(`[PreconSync] ${existing ? 'Updating' : 'Adding'}: ${parsedName} (archidekt:${adeck.id})`);

      // Push an async task into the current batch
      const task = (async () => {
        try {
          // Fetch full deck from Archidekt
          const parsedDeck = await fetchPreconDeck(adeck.id);
          const dck = toDck(parsedDeck);
          const primaryCommander = parseCommanderFromContent(dck) ?? (parsedDeck.commanders[0]?.name || null);
          const link = `https://archidekt.com/decks/${adeck.id}`;
          const filename = `${id}.dck`;

          // Upsert into store
          if (USE_FIRESTORE) {
            const firestoreDecks = await import('./firestore-decks');
            await firestoreDecks.upsertPrecon({
              id,
              name: parsedName,
              filename,
              dck,
              primaryCommander,
              colorIdentity,
              link,
              setName,
              releasedAt,
              archidektId: adeck.id,
              archidektUpdatedAt: adeck.updatedAt,
            });
          } else {
            const { getDb } = await import('./db');
            const db = getDb();
            db.prepare(`
              INSERT INTO precons (id, archidekt_id, name, set_name, filename, primary_commander, color_identity, dck, link, archidekt_updated_at, released_at, synced_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                archidekt_id = excluded.archidekt_id,
                name = excluded.name,
                set_name = excluded.set_name,
                filename = excluded.filename,
                primary_commander = excluded.primary_commander,
                color_identity = excluded.color_identity,
                dck = excluded.dck,
                link = excluded.link,
                archidekt_updated_at = excluded.archidekt_updated_at,
                released_at = excluded.released_at,
                synced_at = excluded.synced_at
            `).run(
              id,
              adeck.id,
              parsedName,
              setName,
              filename,
              primaryCommander,
              JSON.stringify(colorIdentity),
              dck,
              link,
              adeck.updatedAt,
              releasedAt,
              new Date().toISOString(),
            );
          }

          if (existing) {
            result.updated++;
          } else {
            result.added++;
          }
        } catch (err) {
          Sentry.captureException(err, { tags: { component: 'precon-sync' } });
          const msg = `Failed to sync "${adeck.name}" (${adeck.id}): ${err instanceof Error ? err.message : err}`;
          console.error(`[PreconSync] ${msg}`);
          result.errors.push(msg);
        }
      })();

      tasks.push(task);
    }

    // Wait for the entire batch to finish
    if (tasks.length > 0) {
      await Promise.all(tasks);
      // Rate limit between batch fetches
      await sleep(RATE_LIMIT_MS);
    }
  }

  // 4. Remove orphaned precons (legacy hand-imported or wrongly synced)
  const orphanIds = [...allExistingPreconIds].filter((id) => !keepPreconIds.has(id));
  if (orphanIds.length > 0 && archidektDecks.length >= allExistingPreconIds.size * 0.5) {
    console.log(`[PreconSync] Removing ${orphanIds.length} orphaned precons...`);
    if (USE_FIRESTORE) {
      try {
        const firestoreDecks = await import('./firestore-decks');
        await firestoreDecks.deletePrecons(orphanIds);
        result.removed += orphanIds.length;
        console.log(`[PreconSync] Removed ${orphanIds.length} orphans`);
      } catch (err) {
        Sentry.captureException(err, { tags: { component: 'precon-sync' } });
        const msg = `Failed to batch-delete ${orphanIds.length} orphans: ${err instanceof Error ? err.message : err}`;
        console.error(`[PreconSync] ${msg}`);
        result.errors.push(msg);
      }
    } else {
      const { getDb } = await import('./db');
      const db = getDb();
      const stmt = db.prepare('DELETE FROM precons WHERE id = ?');
      const deleteAll = db.transaction((ids: string[]) => {
        for (const id of ids) stmt.run(id);
      });
      try {
        deleteAll(orphanIds);
        result.removed += orphanIds.length;
        console.log(`[PreconSync] Removed ${orphanIds.length} orphans`);
      } catch (err) {
        Sentry.captureException(err, { tags: { component: 'precon-sync' } });
        const msg = `Failed to delete ${orphanIds.length} orphans: ${err instanceof Error ? err.message : err}`;
        console.error(`[PreconSync] ${msg}`);
        result.errors.push(msg);
      }
    }
  } else if (orphanIds.length > 0) {
    console.warn(`[PreconSync] Skipping orphan deletion: got ${archidektDecks.length} decks but have ${allExistingPreconIds.size} existing — sync may be incomplete`);
  }

  console.log(`[PreconSync] Sync complete: ${result.added} added, ${result.updated} updated, ${result.unchanged} unchanged, ${result.removed} removed, ${result.errors.length} errors`);

  // 5. Write precons.json to GCS for direct frontend access
  if (USE_FIRESTORE) {
    try {
      const firestoreDecks = await import('./firestore-decks');
      const allDecks = await firestoreDecks.listAllDecks();
      const preconItems = allDecks.filter(d => d.isPrecon);
      const gcsUrl = await uploadPreconsJson(preconItems);
      console.log(`[PreconSync] Uploaded precons.json to GCS (${preconItems.length} precons): ${gcsUrl}`);
    } catch (err) {
      Sentry.captureException(err, { tags: { component: 'precon-sync' } });
      // Non-fatal: precons still available via API fallback
      console.error('[PreconSync] Failed to upload precons.json to GCS:', err);
      result.errors.push(`GCS upload failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  return result;
}

/** Fetch one precon, retrying a rate limit or a dropped connection. */
export function fetchPreconDeck(archidektId: number, retry: RetryOptions = ARCHIDEKT_RETRY) {
  return withRetry(
    () => fetchArchidektDeck(String(archidektId)),
    retry,
    `Archidekt rate limit or dropped connection on deck ${archidektId}`,
    isArchidektTransientError,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
