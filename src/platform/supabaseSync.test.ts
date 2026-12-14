import { describe, expect, it } from 'vitest';
import { createSupabaseSync, SNAPSHOT_TABLE } from './supabaseSync.ts';

const URL_BASE = 'https://test.supabase.co';
const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'me@example.com' };

class MemoryStorage implements Storage {
  private readonly items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  clear() {
    this.items.clear();
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** A fake Supabase: the password grant and the snapshot table with its version check. */
function fakeSupabase(options: { password?: string } = {}) {
  let row: { version: number; data: unknown } | undefined;
  const requests: string[] = [];
  const fetchFake: typeof fetch = (input, init) => Promise.resolve(route(input, init));
  function route(input: RequestInfo | URL, init?: RequestInit): Response {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? 'GET';
    requests.push(`${method} ${url.pathname}`);
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};

    if (url.pathname === '/auth/v1/token') {
      if (body.password !== (options.password ?? 'secret')) {
        return json(400, {
          code: 400,
          error_code: 'invalid_credentials',
          msg: 'Invalid login credentials',
        });
      }
      const now = Math.floor(Date.now() / 1000);
      return json(200, {
        access_token: 'access',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: now + 3600,
        refresh_token: 'refresh',
        user: { ...USER, aud: 'authenticated', app_metadata: {}, user_metadata: {} },
      });
    }
    if (url.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });

    if (url.pathname === `/rest/v1/${SNAPSHOT_TABLE}`) {
      expect(url.searchParams.get('user_id') ?? `eq.${USER.id}`).toBe(`eq.${USER.id}`);
      if (method === 'GET') return json(200, row ? [row] : []);
      if (method === 'POST') {
        if (row) return json(409, { code: '23505', message: 'duplicate key' });
        row = { version: body.version as number, data: body.data };
        return new Response(null, { status: 201 });
      }
      if (method === 'PATCH') {
        const expected = Number(url.searchParams.get('version')?.replace('eq.', ''));
        if (row?.version !== expected) return json(200, []);
        row = { version: body.version as number, data: body.data };
        return json(200, [{ version: row.version }]);
      }
    }
    return json(404, { message: `unexpected ${method} ${url.pathname}` });
  }
  return {
    fetch: fetchFake,
    requests,
    get row() {
      return row;
    },
  };
}

function connect(server: ReturnType<typeof fakeSupabase>, isOnline = () => true) {
  return createSupabaseSync(
    { url: URL_BASE, publishableKey: 'sb_publishable_test' },
    { fetch: server.fetch, storage: new MemoryStorage(), isOnline },
  );
}

describe('createSupabaseSync', () => {
  it('needs a signed-in user before touching the table', async () => {
    const server = fakeSupabase();
    const { account, remote } = connect(server);
    expect(await account.email()).toBeUndefined();
    expect(await remote.pull()).toEqual({ ok: false, error: { kind: 'signed-out' } });
    expect(server.requests).toEqual([]);
  });

  it('signs in with email and password, and says why it could not', async () => {
    const server = fakeSupabase();
    const { account } = connect(server);
    expect(await account.signIn('me@example.com', 'wrong')).toEqual({
      ok: false,
      error: 'Wrong email or password.',
    });
    expect(await account.signIn(' me@example.com ', 'secret')).toEqual({
      ok: true,
      value: USER.email,
    });
    expect(await account.email()).toBe(USER.email);
    await account.signOut();
    expect(await account.email()).toBeUndefined();
  });

  it('says it is offline when the network is down', async () => {
    const server = fakeSupabase();
    const offline = createSupabaseSync(
      { url: URL_BASE, publishableKey: 'k' },
      {
        fetch: () => Promise.reject(new TypeError('Failed to fetch')),
        storage: new MemoryStorage(),
        isOnline: () => false,
      },
    );
    const result = await offline.account.signIn('me@example.com', 'secret');
    expect(result.ok ? '' : result.error).toMatch(/offline/);
    expect(server.requests).toEqual([]);
  });

  it('creates the copy once, then replaces it only at the version it was based on', async () => {
    const server = fakeSupabase();
    const { account, remote } = connect(server);
    await account.signIn(USER.email, 'secret');

    expect(await remote.pull()).toEqual({ ok: true, value: undefined });
    expect(await remote.push({ n: 1 }, 0)).toEqual({ ok: true, value: 'saved' });
    expect(await remote.push({ n: 2 }, 0)).toEqual({ ok: true, value: 'conflict' });
    expect(await remote.pull()).toEqual({ ok: true, value: { data: { n: 1 }, version: 1 } });

    expect(await remote.push({ n: 3 }, 1)).toEqual({ ok: true, value: 'saved' });
    expect(await remote.push({ n: 4 }, 1)).toEqual({ ok: true, value: 'conflict' });
    expect(server.row).toEqual({ version: 2, data: { n: 3 } });
  });
});
