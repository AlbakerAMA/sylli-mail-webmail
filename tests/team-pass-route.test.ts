// @vitest-environment node
// patches/0005: the pass for the team app, as the webmail's server makes it. The mail server is a stand-in for `fetch`; the cookie is
// read by Bulwark's own code. The example is the one the team app's repo tests too: neither side can change the pass alone.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import example from './sylli-team-pass-example.json';

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined), set: () => {}, delete: () => {} }),
}));

import { GET, POST } from '@/app/api/team-pass/route';
import { encryptPayload } from '@/lib/auth/crypto';
import { stalwartAuthContextCookieName } from '@/lib/auth/session-cookie';
import { rememberSupportCredential } from '@/lib/impersonation/support-credential';
import { makeTeamPass, teamPassConfig } from '@/lib/team-pass/make';

const MAIL = 'https://mail.example.com';
const TEAM = 'https://team.example.com';
const SECRET = 'a secret for this test only, 0123456789';
const ANNA = 'anna@bakery.example.com';
const basic = (user: string, password = 'her password') => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

/** Who is in a cookie slot of this browser. */
const signIn = (slot: number, authHeader: string, { username = ANNA, serverUrl = MAIL } = {}) =>
  jar.set(stalwartAuthContextCookieName(slot), encryptPayload({ serverUrl, username, authHeader, signedInAt: Date.now() }, 'session-context'));

const ask = (headers: Record<string, string> = {}, body = '{}') =>
  POST(new NextRequest('https://webmail.example.com/api/team-pass', {
    method: 'POST', body, headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', 'X-JMAP-Cookie-Slot': '0', ...headers },
  }));
const inside = (pass: string) => JSON.parse(Buffer.from(pass.split('.')[0], 'base64url').toString('utf8'));

const mail = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
/** The mail server's answer: who this is. */
const says = (username: string) => Response.json({
  username, apiUrl: `${MAIL}/jmap/`, accounts: { a: { name: username } }, primaryAccounts: { 'urn:ietf:params:jmap:mail': 'a' },
});

beforeEach(() => {
  jar.clear();
  vi.unstubAllEnvs();
  vi.stubEnv('SESSION_SECRET', 'a session secret for this test only, 0123456789');
  vi.stubEnv('JMAP_SERVER_URL', MAIL);
  vi.stubEnv('TEAM_APP_ORIGIN', `${TEAM}/`);
  vi.stubEnv('TEAM_PASS_SECRET', SECRET);
  mail.mockReset().mockImplementation(async () => says(ANNA));
  vi.stubGlobal('fetch', mail);
});

describe('the pass', () => {
  it('is the example both repos know', () => {
    expect(makeTeamPass(example.secret, example.address, example.made, Buffer.from(example.random, 'hex'))).toBe(example.pass);
  });

  it('is good for 30 seconds and never the same twice', () => {
    const one = inside(makeTeamPass(SECRET, ANNA, 1000)), two = inside(makeTeamPass(SECRET, ANNA, 1000));
    expect(one).toEqual({ v: 1, aud: 'team', a: ANNA, t: 1000, x: 31_000, n: expect.stringMatching(/^[\w-]{22}$/) });
    expect(one.n).not.toBe(two.n);
  });
});

describe('the settings', () => {
  it('names the address, and whether passes are on, never the secret', async () => {
    const response = await GET();
    expect(await response.json()).toEqual({ origin: TEAM, on: true });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('is off without a secret, with one too short, or without an address', async () => {
    signIn(0, basic(ANNA));
    for (const [origin, secret] of [[TEAM, ''], [TEAM, '   '], [TEAM, 'too short'], ['', SECRET], ['javascript:alert(1)', SECRET]]) {
      vi.stubEnv('TEAM_APP_ORIGIN', origin);
      vi.stubEnv('TEAM_PASS_SECRET', secret);
      expect(await (await GET()).json()).toMatchObject({ on: false });
      expect((await ask()).status).toBe(404);
    }
    expect(teamPassConfig({})).toBeNull();
    expect(mail).not.toHaveBeenCalled();
  });
});

describe('asking for a pass', () => {
  it('asks the mail server now, each time, and takes the address from its answer', async () => {
    signIn(0, basic('Anna'), { username: 'Anna' });
    mail.mockImplementation(async () => says('Anna@Bakery.Example.com'));
    const before = Date.now();
    const response = await ask({}, JSON.stringify({ address: 'boris@bakery.example.com' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { pass } = await response.json();
    expect(inside(pass).a).toBe(ANNA);
    expect(inside(pass).t).toBeGreaterThanOrEqual(before);
    await ask();
    expect(mail).toHaveBeenCalledTimes(2);
    expect(String(mail.mock.calls[0][0])).toBe(`${MAIL}/.well-known/jmap`);
    expect(new Headers(mail.mock.calls[0][1].headers).get('authorization')).toBe(basic('Anna'));
  });

  it('bears the time before the mail server was asked', async () => {
    signIn(0, basic(ANNA));
    let asked = 0;
    mail.mockImplementation(async () => { asked = Date.now(); await new Promise((done) => setTimeout(done, 30)); return says(ANNA); });
    expect(inside((await (await ask()).json()).pass).t).toBeLessThanOrEqual(asked);
  });

  it('is for the account of the slot named, and for no other', async () => {
    signIn(0, basic(ANNA));
    signIn(2, 'Bearer a-token-of-boris', { username: 'boris@bakery.example.com' });
    mail.mockImplementation(async (_, init) => says(new Headers(init.headers).get('authorization')!.startsWith('Bearer') ? 'boris@bakery.example.com' : ANNA));
    expect(inside((await (await ask({ 'X-JMAP-Cookie-Slot': '2' })).json()).pass).a).toBe('boris@bakery.example.com');
    mail.mockClear();
    // An empty slot isn't made up for with another one's account.
    for (const [slot, status] of [['1', 401], ['', 400], ['-1', 400], ['0x0', 400], ['999', 400]] as const) {
      const response = await ask({ 'X-JMAP-Cookie-Slot': slot });
      expect([slot, response.status, (await response.json()).pass]).toEqual([slot, status, null]);
    }
    expect(mail).not.toHaveBeenCalled();
  });

  it('gives none to another site', async () => {
    signIn(0, basic(ANNA));
    for (const site of ['cross-site', 'same-site', 'none']) expect((await ask({ 'sec-fetch-site': site })).status).toBe(403);
    expect(mail).not.toHaveBeenCalled();
  });

  it('gives none when the mail server refuses, fails, is not there, or names no address', async () => {
    signIn(0, basic(ANNA));
    const answers: [() => Promise<Response>, number][] = [
      [async () => new Response(null, { status: 401 }), 401],
      [async () => new Response(null, { status: 500 }), 503],
      [async () => { throw new TypeError('fetch failed'); }, 503],
      [async () => says('anna'), 403],
    ];
    for (const [answer, status] of answers) {
      mail.mockImplementation(answer);
      const response = await ask();
      expect([response.status, await response.json()]).toEqual([status, { pass: null }]);
    }
  });

  it('gives none to what signs in without the second factor: app passwords, API keys, the master user, a support session', async () => {
    const support = basic(ANNA, 'made for the support');
    vi.stubEnv('BULWARK_JWT_AUTH_SECRET', 'a hand-off secret for this test only, 0123456789');
    vi.stubEnv('BULWARK_STALWART_MASTER_USER', 'master@example.com');
    vi.stubEnv('BULWARK_STALWART_MASTER_PASSWORD', 'of this test only');
    await rememberSupportCredential(support);
    for (const header of [basic(ANNA, 'app_0123456789'), basic(ANNA, 'APP_0123456789'), 'Bearer API_0123456789', basic(`${ANNA}%master@example.com`), support]) {
      signIn(0, header);
      expect((await ask()).status).toBe(403);
    }
    expect(mail).not.toHaveBeenCalled();
  });

  it('gives none for a mail server that is not the one of this webmail', async () => {
    signIn(0, basic(ANNA), { serverUrl: 'https://mail.elsewhere.example' });
    expect((await ask()).status).toBe(403);
    expect(mail).not.toHaveBeenCalled();
  });

  it('logs neither the pass nor the secret', async () => {
    signIn(0, basic(ANNA));
    const lines: string[] = [];
    for (const way of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, way).mockImplementation((...a) => { lines.push(a.map(String).join(' ')); });
    vi.stubEnv('LOG_LEVEL', 'debug');
    const { pass } = await (await ask()).json();
    mail.mockRejectedValue(new TypeError('fetch failed'));
    await ask();
    vi.restoreAllMocks();
    const text = lines.join('\n');
    expect(text).toContain('No pass for the team app');
    for (const secret of [pass, pass.split('.')[1], SECRET, ANNA]) expect(text).not.toContain(secret);
  });
});
