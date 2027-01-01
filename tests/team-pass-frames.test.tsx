// patches/0005: the page's half. The team app's page asks from its frame, and only it gets a pass; another account makes its frames anew;
// an account that signs out ends the team app's session, also without a frame in this tab. Bulwark's own frames host and stores run here,
// with a stand-in for `fetch`.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminSidebarApp } from '@/lib/admin/types';

let path = '/en';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({ locale: 'en' }), usePathname: () => path }));

import { SidebarAppFramesHost } from '@/components/layout/sidebar-app-frames-host';
import { forgetTeamApp, passOfShownAccount } from '@/lib/team-pass/client';
import { useAccountStore, type AccountEntry } from '@/stores/account-store';
import { useAuthStore } from '@/stores/auth-store';
import { usePolicyStore } from '@/stores/policy-store';
import { useSidebarAppFramesStore } from '@/stores/sidebar-app-frames-store';

const TEAM = 'https://team.example.com';
const app = (id: string, url: string): AdminSidebarApp => ({ id: `admin-app-${id}`, name: id, url, icon: 'Globe', openMode: 'inline', showOnMobile: true } as AdminSidebarApp);
const CHAT = app('chat', `${TEAM}/open/chat`), HELP = app('help', 'https://help.example.com/');
const account = (name: string, cookieSlot: number, more: Partial<AccountEntry> = {}) =>
  ({ id: `${name}@example.com@mail`, username: `${name}@example.com`, email: `${name}@example.com`, serverUrl: 'https://mail.example.com', cookieSlot, authMode: 'basic', ...more }) as AccountEntry;
const ANNA = account('anna', 0), BORIS = account('boris', 3);
const NONCE = '0123456789abcdef0123456789abcdef';

let config: { origin: string | null; on: boolean } | null;
let passes: (slot: string) => { status: number; pass: string | null };
let ending: () => Promise<Response>;
const calls: { url: string; method: string; slot: string | null; init?: RequestInit }[] = [];
const called = (url: string, method: string) => calls.filter((c) => c.url === url && c.method === method);
const ends = () => called(`${TEAM}/api/session/end`, 'POST');

function signedIn(accounts: AccountEntry[], active: AccountEntry | null) {
  act(() => {
    useAccountStore.setState({ accounts, activeAccountId: active?.id ?? null });
    useAuthStore.setState({ isAuthenticated: !!active, activeAccountId: active?.id ?? null });
  });
}
const open = (...apps: AdminSidebarApp[]) =>
  act(() => apps.forEach(({ id, url, name }) => useSidebarAppFramesStore.getState().open({ id, url, name }, true)));
const frame = (name = 'chat') => screen.getByTitle(name) as HTMLIFrameElement;
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });

/** The app's page asks the window around it. Gives what it is told, and to which origin. */
async function asks(from: HTMLIFrameElement, { origin = TEAM, data = { type: 'sylli:team-pass', version: 1, nonce: NONCE } as unknown } = {}) {
  const told = vi.spyOn(from.contentWindow!, 'postMessage').mockImplementation(() => {});
  act(() => { window.dispatchEvent(new MessageEvent('message', { data, origin, source: from.contentWindow })); });
  await settle();
  const out = told.mock.calls.map(([message, target]) => ({ message, target }));
  told.mockRestore();
  return out;
}

beforeEach(() => {
  path = '/en';
  calls.length = 0;
  localStorage.clear();
  forgetTeamApp();
  config = { origin: TEAM, on: true };
  passes = (slot) => ({ status: 200, pass: `pass of slot ${slot}` });
  ending = async () => new Response(null, { status: 204 });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? 'GET', slot = new Headers(init?.headers).get('X-JMAP-Cookie-Slot');
    calls.push({ url, method, slot, init });
    if (url === `${TEAM}/api/session/end`) return ending();
    if (url === '/api/team-pass' && method === 'GET') return config ? Response.json(config) : new Response(null, { status: 502 });
    if (url === '/api/team-pass') { const { status, pass } = passes(slot!); return Response.json({ pass }, { status }); }
    return new Response(null, { status: 404 });
  });
  usePolicyStore.setState((s) => ({ loaded: true, policy: { ...s.policy, defaultSidebarApps: [CHAT, HELP] } }));
  useSidebarAppFramesStore.setState({ frames: [], shown: [], badges: {}, hosts: [], held: [] });
  signedIn([], null);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('a pass', () => {
  it('goes to the team app that asks, for the account shown, to its origin only', async () => {
    signedIn([ANNA, BORIS], BORIS);
    render(<SidebarAppFramesHost />);
    open(CHAT);
    await settle();
    expect(await asks(frame())).toEqual([{ target: TEAM, message: { type: 'sylli:team-pass-answer', version: 1, nonce: NONCE, pass: 'pass of slot 3' } }]);
    expect(calls.every((c) => !c.url.includes('pass of'))).toBe(true);
  });

  it('goes to nobody else', async () => {
    signedIn([ANNA], ANNA);
    render(<SidebarAppFramesHost />);
    open(CHAT, HELP, app('own', `${TEAM}/open/chat`));
    await settle();
    // Another app of the side bar, from its own address and pretending; the team app's frame gone elsewhere; an app the person added themself.
    expect(await asks(frame('help'), { origin: 'https://help.example.com' })).toEqual([]);
    expect(await asks(frame('help'))).toEqual([]);
    expect(await asks(frame(), { origin: 'https://team.example.com.evil.example' })).toEqual([]);
    expect(await asks(frame(), { origin: 'null' })).toEqual([]);
    expect(await asks(frame('own'))).toEqual([]);
    // A window that is no frame of ours.
    const told = vi.spyOn(window, 'postMessage');
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'sylli:team-pass', version: 1, nonce: NONCE }, origin: TEAM, source: window })); });
    await settle();
    expect(told).not.toHaveBeenCalled();
    told.mockRestore();
    // Not a question.
    for (const data of [null, 'sylli:team-pass', { type: 'sylli:team-pass', version: 2, nonce: NONCE }, { type: 'sylli:team-pass', version: 1, nonce: 'short' }, { type: 'sylli:team-pass', version: 1 }]) {
      expect(await asks(frame(), { data })).toEqual([]);
    }
    expect(called('/api/team-pass', 'POST')).toEqual([]);
  });

  it('there is none: the app hears so at once, and shows its form', async () => {
    signedIn([ANNA], ANNA);
    render(<SidebarAppFramesHost />);
    open(CHAT);
    await settle();
    for (const status of [401, 403, 503]) {
      passes = () => ({ status, pass: null });
      expect((await asks(frame()))[0].message).toEqual({ type: 'sylli:team-pass-answer', version: 1, nonce: NONCE });
    }
    signedIn([{ ...ANNA, impersonated: true }], ANNA);
    calls.length = 0;
    expect((await asks(frame()))[0].message).not.toHaveProperty('pass');
    expect(called('/api/team-pass', 'POST')).toEqual([]);
  });

  it('a token that ended is renewed, once', async () => {
    const own = { ...ANNA, authMode: 'oauth' as const };
    signedIn([own], own);
    const refresh = vi.fn(async () => 'a new token');
    const before = useAuthStore.getState().refreshAccessToken;
    act(() => useAuthStore.setState({ refreshAccessToken: refresh }));
    render(<SidebarAppFramesHost />);
    open(CHAT);
    await settle();
    passes = () => (refresh.mock.calls.length ? { status: 200, pass: 'after renewing' } : { status: 401, pass: null });
    expect((await asks(frame()))[0].message).toMatchObject({ pass: 'after renewing' });
    passes = () => ({ status: 401, pass: null });
    expect((await asks(frame()))[0].message).not.toHaveProperty('pass');
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledWith({ accountId: ANNA.id });
    act(() => useAuthStore.setState({ refreshAccessToken: before }));
  });

  it('asked for by one account is not given once another is shown', async () => {
    signedIn([ANNA, BORIS], ANNA);
    render(<SidebarAppFramesHost />);
    open(CHAT);
    await settle();
    const old = frame().contentWindow!;
    const told = vi.spyOn(old, 'postMessage').mockImplementation(() => {});
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'sylli:team-pass', version: 1, nonce: NONCE }, origin: TEAM, source: old })); });
    signedIn([ANNA, BORIS], BORIS);
    await settle();
    expect(told).not.toHaveBeenCalled();
    const late = passOfShownAccount();
    signedIn([ANNA, BORIS], ANNA);
    expect(await late).toBeNull();
  });

  it('switched off: the app hears so, and nothing else changes', async () => {
    config = { origin: TEAM, on: false };
    signedIn([ANNA, BORIS], ANNA);
    render(<SidebarAppFramesHost />);
    await settle();
    open(CHAT);
    const before = frame();
    expect((await asks(before))[0].message).toEqual({ type: 'sylli:team-pass-answer', version: 1, nonce: NONCE, off: true });
    signedIn([ANNA, BORIS], BORIS);
    await settle();
    expect(frame()).toBe(before);
    signedIn([], null);
    await settle();
    expect(ends()).toEqual([]);
    expect(called('/api/team-pass', 'POST')).toEqual([]);
  });
});

describe('another account shown', () => {
  it("makes the team app's frames anew at its own address, and leaves the others", async () => {
    signedIn([ANNA, BORIS], ANNA);
    render(<SidebarAppFramesHost />);
    await settle();
    open(CHAT, HELP);
    act(() => useSidebarAppFramesStore.getState().setBadge(CHAT.id, { count: 4 }));
    const [chat, help] = [frame(), frame('help')];
    signedIn([ANNA, BORIS], BORIS);
    expect(chat.isConnected).toBe(false);
    expect(frame()).not.toBe(chat);
    expect(frame()).toHaveAttribute('src', CHAT.url);
    expect(frame('help')).toBe(help);
    expect(useSidebarAppFramesStore.getState().badges[CHAT.id]).toBeUndefined();
  });
});

describe('a link to the team app', () => {
  const link = (to: AdminSidebarApp, src: string) =>
    act(() => { useSidebarAppFramesStore.getState().openAt({ id: to.id, url: to.url, name: to.name }, src, true); });

  it("opens the app's own address: the page behind the link would show whoever was there last", async () => {
    signedIn([ANNA], ANNA);
    render(<SidebarAppFramesHost />);
    await settle();
    link(CHAT, `${TEAM}/chat/7`);
    expect(frame()).toHaveAttribute('src', CHAT.url);
    const went = vi.spyOn(frame(), 'src', 'set');
    link(CHAT, `${TEAM}/chat/7`);
    expect(went.mock.calls).toEqual([[CHAT.url]]);
    link(HELP, 'https://help.example.com/phone');
    expect(frame('help')).toHaveAttribute('src', 'https://help.example.com/phone');
  });

  it('waits until it is known which app that is', async () => {
    config = null;
    signedIn([ANNA], ANNA);
    render(<SidebarAppFramesHost />);
    link(CHAT, `${TEAM}/chat/7`);
    await settle();
    expect(screen.queryByTitle('chat')).toBeNull();
  });
});

describe('signing out', () => {
  it("ends the team app's session, without a frame in this tab", async () => {
    signedIn([ANNA], ANNA);
    render(<SidebarAppFramesHost />);
    await settle();
    expect(ends()).toEqual([]);
    signedIn([], null);
    expect(ends()).toHaveLength(1);
    // Nothing the browser would have to ask about first, and it outlives the page.
    expect(ends()[0].init).toEqual({ method: 'POST', credentials: 'include', keepalive: true });
  });

  it('of one account of two, or a session that ran out: ends it too, and the other one starts anew after that', async () => {
    for (const left of [[BORIS], [{ ...ANNA, awaitingSignIn: true }, BORIS]]) {
      signedIn([ANNA, BORIS], ANNA);
      const { unmount } = render(<SidebarAppFramesHost />);
      await settle();
      open(CHAT);
      calls.length = 0;
      let done = (_: Response) => {};
      ending = () => new Promise((resolve) => { done = resolve; });
      signedIn(left, BORIS);
      expect(ends()).toHaveLength(1);
      expect(screen.queryByTitle('chat')).toBeNull();
      await act(async () => done(new Response(null, { status: 204 })));
      await waitFor(() => expect(frame()).toHaveAttribute('src', CHAT.url));
      unmount();
    }
  });

  it('does not wait for ever', async () => {
    vi.useFakeTimers();
    signedIn([ANNA, BORIS], ANNA);
    render(<SidebarAppFramesHost />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    open(CHAT);
    ending = () => new Promise(() => {});
    signedIn([BORIS], BORIS);
    expect(screen.queryByTitle('chat')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(frame()).toBeInTheDocument();
  });

  it('that could not be told is made up for on the sign-in page, until it was heard twice', async () => {
    signedIn([ANNA], ANNA);
    const { unmount } = render(<SidebarAppFramesHost />);
    await settle();
    unmount();
    // The browser was closed; the webmail's session is over; the next person opens the sign-in page.
    signedIn([], null);
    vi.useFakeTimers();
    calls.length = 0;
    path = '/en/login';
    let heard = false;
    ending = async () => { if (!heard) throw new TypeError('Failed to fetch'); return new Response(null, { status: 204 }); };
    const page = render(<SidebarAppFramesHost />);
    await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
    expect(ends()).toHaveLength(2);
    heard = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(ends()).toHaveLength(3);
    page.unmount();
    // Said and done: a session made at the team app itself since isn't touched.
    render(<SidebarAppFramesHost />);
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(ends()).toHaveLength(3);
  });

  it('is said twice on the sign-in page: a pass may have been on its way', async () => {
    signedIn([ANNA], ANNA);
    render(<SidebarAppFramesHost />).unmount();
    signedIn([], null);
    vi.useFakeTimers();
    path = '/en/login';
    render(<SidebarAppFramesHost />);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_900); });
    expect(ends()).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(ends()).toHaveLength(2);
  });

  it('on the sign-in page of a browser nobody was signed in to: nothing', async () => {
    path = '/en/login';
    render(<SidebarAppFramesHost />);
    await settle();
    expect(calls).toEqual([]);
  });
});
