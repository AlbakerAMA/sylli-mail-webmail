// The way to the help pages, made with settings of Bulwark only: HELP_URL (a Help link) and an announcement in policy.json (a bar
// above every app). No patch. These tests guard what we rely on, so that a new Bulwark release can't change it unnoticed. The
// workflow copies this file into Bulwark's source and runs it there, beside Bulwark's own tests of the two.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HelpLinks } from '@/components/layout/help-links';
import { OrgAnnouncement } from '@/components/org/org-announcement';
import { configManager } from '@/lib/admin/config-manager';
import { announcementText } from '@/lib/org-announcement';
import { purgeSignedOutData } from '@/lib/sign-out-cleanup';
import { useAuthStore } from '@/stores/auth-store';
import { usePolicyStore } from '@/stores/policy-store';

const HELP = 'https://help.example.com/help';
/** All that our policy.json says. */
const bar = (text = `You can also read your mail on your phone or in Outlook. See how, with pictures: ${HELP}`) => ({
  organisation: { announcement: { id: 'sylli-help', severity: 'info', text: { en: text }, fallbackLocale: 'en', dismissible: true } },
});

let dir = '';
const file = () => path.join(dir, 'policy.json');
/** policy.json as the server reads it, and the browser with it. */
async function serve(policy: object | null) {
  if (policy) writeFileSync(file(), JSON.stringify(policy)); else if (existsSync(file())) rmSync(file());
  await configManager.reload();
  act(() => usePolicyStore.setState({ policy: configManager.getPolicy() }));
  return configManager.getPolicy();
}
const shown = () => screen.queryByTestId('org-announcement');

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sylli-policy-'));
  vi.stubEnv('ADMIN_CONFIG_DIR', dir);
  vi.stubEnv('ADMIN_CONFIG_READONLY', 'true');
  localStorage.clear();
  useAuthStore.setState({ activeAccountId: 'anna@example.com@mail.example.com' });
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe('the policy file with the bar', () => {
  it('changes nothing else: plugins stay off, no push relays, every other value as without the file', async () => {
    const { organisation: before, ...rest } = structuredClone(await serve(null));
    const { organisation, ...others } = structuredClone(await serve(bar()));
    expect(others.features).toMatchObject({ pluginsEnabled: false, pluginsUploadEnabled: false });
    expect([others.pushRelays, others.pushRelayUrl]).toEqual([[], '']);
    // Without a file Bulwark leaves out what is empty; a file it fills in.
    const filled = structuredClone(await serve({}));
    expect(others).toEqual({ ...filled, organisation: undefined });
    for (const [key, value] of Object.entries(rest)) expect(others[key as keyof typeof others], key).toEqual(value);
    expect({ ...organisation, announcement: null }).toEqual({ ...filled.organisation, announcement: null });
    expect(before ?? null).toBeNull();
  });

  it('taken away, the bar is gone', async () => {
    await serve(bar());
    render(<OrgAnnouncement />);
    expect(shown()).not.toBeNull();
    await serve(null);
    expect(shown()).toBeNull();
  });
});

describe('the bar', () => {
  it('leads to the help pages in a new tab, by mouse and by keyboard', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await serve(bar());
    render(<OrgAnnouncement />);
    const link = screen.getByRole('link'), close = screen.getByRole('button');
    expect([link.getAttribute('href'), link.getAttribute('target'), link.textContent]).toEqual([HELP, '_blank', HELP]);
    // Real links and buttons in the page's order: Tab reaches both, Enter is a click.
    for (const e of [link, close]) { e.focus(); expect(document.activeElement).toBe(e); expect(e.tabIndex).toBe(0); }
    expect(link.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(link);
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith(HELP, '_blank', 'noopener,noreferrer'));
    open.mockRestore();
  });

  it('stays closed after closing: on a reload, after signing out, and when only the file is written again', async () => {
    await serve(bar());
    const { unmount } = render(<OrgAnnouncement />);
    fireEvent.click(screen.getByRole('button'));
    expect(shown()).toBeNull();
    unmount();
    purgeSignedOutData();
    await serve(null);
    await serve(bar());
    render(<OrgAnnouncement />);
    expect(shown()).toBeNull();
    // Another account in this browser hasn't closed it; other words are something new for everybody.
    act(() => useAuthStore.setState({ activeAccountId: 'ben@example.com@mail.example.com' }));
    expect(shown()).not.toBeNull();
    act(() => useAuthStore.setState({ activeAccountId: 'anna@example.com@mail.example.com' }));
    expect(shown()).toBeNull();
    await serve(bar(`New words: ${HELP}`));
    expect(shown()).not.toBeNull();
  });
});

describe('the words', () => {
  it('of the bar and the link name no "Bulwark" in any language', () => {
    const languages = readdirSync('locales').filter((l) => existsSync(`locales/${l}/common.json`));
    expect(languages.length).toBeGreaterThan(10);
    for (const l of languages) {
      const { org_notice, help_links } = JSON.parse(readFileSync(`locales/${l}/common.json`, 'utf8'));
      expect(JSON.stringify([org_notice, help_links]), l).not.toContain('Bulwark');
      if (l === 'en') expect([org_notice.dismiss, help_links.help]).toEqual(['Close announcement', 'Help']);
    }
  });

  it('of the bar show in English to somebody who reads the webmail in another language', () => {
    const { announcement } = bar().organisation;
    for (const locale of ['de', 'ar', 'en']) expect(announcementText(announcement as never, locale), locale).toBe(announcement.text.en);
  });

  it('without HELP_URL there is no link', () => {
    expect(render(<HelpLinks />).container.innerHTML).toBe('');
  });
});
