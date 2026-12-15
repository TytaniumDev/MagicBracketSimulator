/**
 * Tests for the precon release date, precon list paging and the retry of
 * rate limits (including Retry-After) and dropped connections in archidekt-sync.ts.
 *
 * Run with: npx tsx lib/archidekt-sync.test.ts
 */

import { preconReleaseDate, fetchPreconDeck, fetchArchidektPreconList } from './archidekt-sync';
import { isArchidektRateLimit, isArchidektConnectionError, parseRetryAfter, ArchidektHttpError, archidektRetryAfterMs } from './ingestion/archidekt';
import { withRetry } from './retry';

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

test('preconReleaseDate: takes the date from Archidekt createdAt', () => {
  assertEqual(preconReleaseDate({ createdAt: '2023-04-06T12:30:00.123456Z' }), '2023-04-06', 'date');
});

test('parseRetryAfter: reads a delay in seconds', () => {
  assertEqual(parseRetryAfter('30'), 30_000, 'ms');
});

test('parseRetryAfter: reads an HTTP date', () => {
  const now = Date.parse('2026-12-10T07:00:00Z');
  assertEqual(parseRetryAfter('Thu, 10 Dec 2026 07:00:45 GMT', now), 45_000, 'ms');
});

test('parseRetryAfter: ignores a missing or unreadable header', () => {
  assertEqual(parseRetryAfter(null), undefined, 'missing');
  assertEqual(parseRetryAfter('soon'), undefined, 'unreadable');
});

async function testAsync(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`✓ ${name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ name, passed: false, error: message });
    console.log(`✗ ${name}`);
    console.log(`  Error: ${message}`);
  }
}

/** Answer each fetch with the next status in turn; returns the call count. */
function stubFetch(statuses: number[]): { calls: () => number } {
  let calls = 0;
  globalThis.fetch = (async () => {
    const status = statuses[Math.min(calls, statuses.length - 1)];
    calls++;
    if (status !== 200) return new Response(null, { status });
    return new Response(JSON.stringify({ name: 'Test', cards: [] }), { status: 200 });
  }) as typeof fetch;
  return { calls: () => calls };
}

const NO_WAIT = { maxAttempts: 3, delayMs: 0 };

/** What Node's fetch throws when the server closes the socket mid-request. */
function droppedConnection(): TypeError {
  const cause = Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' });
  return new TypeError('fetch failed', { cause });
}

async function runAsyncTests() {
  const realFetch = globalThis.fetch;
  try {
    await testAsync('fetchPreconDeck: retries a 429 and returns the deck', async () => {
      const stub = stubFetch([429, 200]);
      await fetchPreconDeck(1, NO_WAIT);
      assertEqual(stub.calls(), 2, 'fetch calls');
    });

    await testAsync('fetchPreconDeck: gives up after the last 429 attempt', async () => {
      const stub = stubFetch([429]);
      let error: unknown;
      try {
        await fetchPreconDeck(1, NO_WAIT);
      } catch (err) {
        error = err;
      }
      assertEqual(isArchidektRateLimit(error), true, 'rate-limit error');
      assertEqual(stub.calls(), 3, 'fetch calls');
    });

    await testAsync('fetchPreconDeck: retries a dropped connection and returns the deck', async () => {
      let calls = 0;
      globalThis.fetch = (async () => {
        calls++;
        if (calls === 1) throw droppedConnection();
        return Response.json({ name: 'Test', cards: [] });
      }) as typeof fetch;
      const deck = await fetchPreconDeck(1, NO_WAIT);
      assertEqual(deck.name, 'Test', 'deck');
      assertEqual(calls, 2, 'fetch calls');
    });

    await testAsync('fetchPreconDeck: gives up after the last dropped connection', async () => {
      let calls = 0;
      globalThis.fetch = (async () => {
        calls++;
        throw droppedConnection();
      }) as typeof fetch;
      let error: unknown;
      try {
        await fetchPreconDeck(1, NO_WAIT);
      } catch (err) {
        error = err;
      }
      assertEqual(isArchidektConnectionError(error), true, 'connection error');
      assertEqual(calls, 3, 'fetch calls');
    });

    await testAsync('fetchPreconDeck: does not retry other failures', async () => {
      const stub = stubFetch([500]);
      let error: unknown;
      try {
        await fetchPreconDeck(1, NO_WAIT);
      } catch (err) {
        error = err;
      }
      assertEqual(error instanceof Error, true, 'throws');
      assertEqual(isArchidektRateLimit(error), false, 'not a rate limit');
      assertEqual(stub.calls(), 1, 'fetch calls');
    });

    await testAsync('fetchArchidektPreconList: follows http next links over https', async () => {
      const urls: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = String(input);
        urls.push(url);
        const page2 = url.includes('page=2');
        return Response.json({
          count: 2,
          next: page2 ? null : 'http://archidekt.com/api/decks/v3/?page=2',
          results: [{ id: page2 ? 2 : 1, name: 'Deck', updatedAt: '', createdAt: '', colors: {} }],
        });
      }) as typeof fetch;
      const decks = await fetchArchidektPreconList(NO_WAIT, 0);
      assertEqual(decks.map((d) => d.id), [1, 2], 'decks');
      assertEqual(urls[1], 'https://archidekt.com/api/decks/v3/?page=2', 'second page url');
    });

    await testAsync('fetchArchidektPreconList: retries a rate-limited page', async () => {
      let calls = 0;
      globalThis.fetch = (async () => {
        calls++;
        if (calls === 1) return new Response(null, { status: 429 });
        return Response.json({ count: 1, next: null, results: [{ id: 1, name: 'Deck', updatedAt: '', createdAt: '', colors: {} }] });
      }) as typeof fetch;
      const decks = await fetchArchidektPreconList(NO_WAIT, 0);
      assertEqual(decks.length, 1, 'decks');
      assertEqual(calls, 2, 'fetch calls');
    });

    await testAsync('fetchArchidektPreconList: retries a page whose connection drops', async () => {
      let calls = 0;
      globalThis.fetch = (async () => {
        calls++;
        if (calls === 1) throw droppedConnection();
        return Response.json({ count: 1, next: null, results: [{ id: 1, name: 'Deck', updatedAt: '', createdAt: '', colors: {} }] });
      }) as typeof fetch;
      const decks = await fetchArchidektPreconList(NO_WAIT, 0);
      assertEqual(decks.length, 1, 'decks');
      assertEqual(calls, 2, 'fetch calls');
    });

    await testAsync('fetchArchidektPreconList: keeps the Retry-After wait on the error', async () => {
      globalThis.fetch = (async () =>
        new Response(null, { status: 429, headers: { 'Retry-After': '12' } })) as typeof fetch;
      let error: unknown;
      try {
        await fetchArchidektPreconList({ maxAttempts: 1 }, 0);
      } catch (err) {
        error = err;
      }
      assertEqual(isArchidektRateLimit(error), true, 'rate-limit error');
      assertEqual(archidektRetryAfterMs(error), 12_000, 'retry after');
    });

    await testAsync('withRetry: waits at least as long as Retry-After asks', async () => {
      let calls = 0;
      const started = Date.now();
      await withRetry(
        async () => {
          calls++;
          if (calls === 1) throw new ArchidektHttpError('slow down', 429, 50);
          return 'ok';
        },
        { maxAttempts: 2, delayMs: 0, retryAfterMs: archidektRetryAfterMs },
      );
      assertEqual(Date.now() - started >= 45, true, 'waited for Retry-After');
    });

    await testAsync('withRetry: caps the wait at maxDelayMs', async () => {
      let calls = 0;
      const started = Date.now();
      await withRetry(
        async () => {
          calls++;
          if (calls === 1) throw new ArchidektHttpError('slow down', 429, 60_000);
          return 'ok';
        },
        { maxAttempts: 2, delayMs: 0, retryAfterMs: archidektRetryAfterMs, maxDelayMs: 10 },
      );
      assertEqual(Date.now() - started < 1000, true, 'wait was capped');
    });
  } finally {
    globalThis.fetch = realFetch;
  }
}

runAsyncTests().then(() => {
  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  console.log(`\nPassed: ${passed}/${results.length}`);
  console.log(`Failed: ${failed}/${results.length}`);
  if (failed > 0) process.exit(1);
});
