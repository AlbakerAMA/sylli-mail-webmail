# sylli-mail-webmail

The webmail of **Sylli Mail** is [Bulwark Webmail](https://github.com/bulwarkmail/webmail)
(GNU AGPL-3.0), built from Bulwark's official source with **text and logo changes and five small patches**:

1. In Bulwark's UI text files (`locales/*/common.json` and `locales/*/plain.json`), the product name
   "Bulwark Webmail", "Bulwark Mail" and "Bulwark" becomes "Sylli Mail" ([`rebrand/rebrand.py`](rebrand/rebrand.py)).
2. Our logo files and install pictures ([`branding/`](branding/)) are added to Bulwark's `public/branding/`.
   The install pictures also replace Bulwark's own `public/screenshot-*.png`, which show a demo mailbox with a
   made-up person in it.
3. One patch, [`patches/0001-hide-phone-app-qr-sign-in.patch`](patches/0001-hide-phone-app-qr-sign-in.patch)
   (2 files), hides the QR code sign-in for Bulwark's phone app in Settings > Security. That
   section tells users to sign in to "the Bulwark Mail app", an app we don't offer, and no Bulwark setting hides
   it. The patch also removes its entry from the settings search. The build fails if the patch doesn't apply
   cleanly, so a new Bulwark release can't bring the section back unnoticed.
4. A second patch, [`patches/0002-default-theme-author.patch`](patches/0002-default-theme-author.patch)
   (1 line), shows a theme without an author of its own, so the default one,
   in Settings > Appearance > Themes as "Default / Sylli Mail" instead of "Default / Bulwark". The author there is a
   fixed text in the code, which the rebrand can't reach.
5. A third patch, [`patches/0003-sending-paused-text.patch`](patches/0003-sending-paused-text.patch)
   (2 files and a test), says "Sending is paused for your business. Ask your admin." when the mail server refuses a
   mail because the business's sending is paused. Without it people read the server's own answer under "Try again".
6. A fourth patch, [`patches/0004-no-theme-directory-card.patch`](patches/0004-no-theme-directory-card.patch)
   (1 file and its test), leaves out the last card of the theme list, a link to Bulwark's theme directory with "Ask your
   administrator to add more". We don't offer that directory, and no Bulwark setting hides the card.
7. A fifth patch, [`patches/0005-one-sign-in-team-app.patch`](patches/0005-one-sign-in-team-app.patch)
   (4 new files, and a few lines in 3), gives the webmail and one app of its side bar a single sign-in and a single
   sign-out. Without the two settings of [One sign-in with a team app](#one-sign-in-with-a-team-app) it does nothing.

No other program code is changed. Bulwark's own `Dockerfile` builds the image, unmodified. This repository holds
everything needed to rebuild the image, as the AGPL asks: the build workflow, the rebrand script and its lists,
the patches, the logos and the install pictures.

The image: `ghcr.io/albakerama/sylli-mail-webmail:<bulwark version>-sylli.<n>`, for example `1.26.4-sylli.2`.

## What stays "Bulwark", and why

- **Bulwark's phone and desktop apps and hosted services.** Texts about the Bulwark Mail phone app (sign-in
  handed to the app; the QR sign-in texts stay in the text files but the section is hidden by the patch), the Bulwark desktop app (tray, updates, "Bulwark Files", sign-in through the browser,
  "Use my organisation's Bulwark") and Bulwark's hosted push relay keep Bulwark's name, because those apps and
  services exist under that name and we don't make them. The keys are listed in
  [`rebrand/keep-keys.txt`](rebrand/keep-keys.txt).
- **Things users don't read as text:** URLs (`bulwarkmail.org`), lowercase ids, header names, file names of
  Bulwark's own logos, plugin docs, demo data, and the other strings
  listed with a reason in [`check/allowed-strings.txt`](check/allowed-strings.txt). These live in Bulwark's
  program code, not its text files, so changing them would mean changing code, which this build does only for
  the patches above.
- **Parts of the admin console** (for operators only). Since Bulwark 1.26 its texts are in the text files too, so most of
  it says "Sylli Mail" now. What is about Bulwark itself keeps the name: its licence, releases, updater, marketplace,
  usage statistics and phone app (also in `rebrand/keep-keys.txt`).
- **Known gaps:** a few code strings users *can* see (the OAuth client name shown by Stalwart, read-receipt and
  phishing-report fields) are listed in the "GAP" group of that file, so they
  stay visible and on record.

After every build, [`check/check_bundle.py`](check/check_bundle.py) searches the built UI (`.next/static`,
`.next/server`, `public`) for "Bulwark" and fails the build if it finds it anywhere else. So "no Bulwark left"
is checked for every release, not assumed.

## How a build runs

[`.github/workflows/build.yml`](.github/workflows/build.yml), on GitHub Actions (manually, or on every push to
`main`):

1. checks out `bulwarkmail/webmail` at the exact tag (input `bulwark_tag`, default `1.26.4`);
2. runs `rebrand/rebrand.py`, which prints how many texts changed per locale and fails if it finds no "Bulwark"
   at all (that would mean Bulwark changed its file layout);
3. copies `branding/*.svg` and `branding/*.png` to `public/branding/`, and our install pictures over Bulwark's
   `public/screenshot-*.png`;
4. applies `patches/*.patch` with `git apply` and stops if one doesn't apply cleanly. A separate job applies the
   patches and runs Bulwark's own unit tests for Settings > Security, Themes, the settings search, a send that fails and the
   help link and bar, the side bar's apps, and our own in [`tests/`](tests/), then Bulwark's typecheck; the image is built
   only if they pass;
5. `docker build` with Bulwark's `Dockerfile` (`GIT_COMMIT` = the upstream commit);
6. checks that the phone-app QR sign-in and the link to the theme directory are not in the browser code, that the default theme's author is
   "Sylli Mail", that every install picture in the image is ours, and checks the built UI for "Bulwark" (above);
7. smoke test: starts the image with the settings below and checks that the sign-in page answers 200 and shows
   our name, that the help address reaches the browser, that nobody gets a pass for the team app without signing in, and that the manifest lists our install pictures at the right sizes;
8. pushes `ghcr.io/albakerama/sylli-mail-webmail:<tag>-sylli.<n>` (input `build_number`, default `2`) and writes
   the digest in the run's summary. An existing tag is never replaced unless `replace_existing` is set.

### Rebuild for a new Bulwark release

1. Run the workflow ("Run workflow" on the Actions tab) with the new `bulwark_tag` and `build_number` `1`, or
   bump the defaults in the workflow and push.
2. If a patch no longer applies, redo it against the new release and check it the same way. 0001: the two
   places Settings > Security renders `LinkDeviceSection`, its import and its settings-search entry. 0002: the
   fallback of `theme?.author` in `components/settings/themes-settings.tsx`. 0003: the first lines of
   `sendFailureMessage` and `composerSendErrorToast`. 0004: the card `MoreThemes` in
   `components/settings/themes-settings.tsx`, which 0002 changes too. 0005: new files but for five lines in
   `components/layout/sidebar-app-frames-host.tsx` (the hook; where a frame starts, twice; its React key; which one waits)
   and a name in `WEBMAIL_API_ROUTES` and in `API_GROUPS`. What it leans on: `stalwartCredentialsOfSlot`, `fetchJmapSessionIdentity`,
   `isSupportSession`, and that a sign-out takes the account from `account-store` or sets `isAuthenticated` to false.
3. If the rebrand step warns about a keep-key that no longer exists, or the check lists new "Bulwark" text,
   classify it: rename it (nothing to do: it's renamed unless listed), keep it (add the key to
   `rebrand/keep-keys.txt` if it's about Bulwark's apps), or allow it with a reason in
   `check/allowed-strings.txt` if users never see it.
4. Use the new image on staging first.

### Run the scripts locally

```sh
git clone --branch 1.26.4 https://github.com/bulwarkmail/webmail upstream
python3 rebrand/rebrand.py upstream --dry-run      # counts only
python3 rebrand/rebrand.py upstream                # changes the files
```

Python 3.8 or later, standard library only.

## Settings the image is run with

The image is Bulwark, so every Bulwark setting works. For our name, logos and install pictures:

```env
APP_NAME=Sylli Mail
FAVICON_URL=/branding/sylli-mail-icon.svg
PWA_ICON_URL=/branding/sylli-mail-icon.svg
APP_LOGO_LIGHT_URL=/branding/sylli-mail-logo-light.svg
APP_LOGO_DARK_URL=/branding/sylli-mail-logo-dark.svg
LOGIN_LOGO_LIGHT_URL=/branding/sylli-mail-logo-light.svg
LOGIN_LOGO_DARK_URL=/branding/sylli-mail-logo-dark.svg
PWA_SCREENSHOT_MOBILE_URL=/branding/sylli-mail-screenshot-540x720.png
PWA_SCREENSHOT_DESKTOP_URL=/branding/sylli-mail-screenshot-1280x720.png
SOURCE_CODE_URL=https://github.com/AlbakerAMA/sylli-mail-webmail
```

### Help link and bar

Two Bulwark settings lead people to help pages of your own; neither needs a patch, and without them nothing shows:

- **Help link:** `HELP_URL=https://help.example.com/help` puts "Help" on the sign-in page, in Settings and in the account
  menu. It opens in a new tab.
- **Bar:** an announcement in `/app/data/admin/policy.json` shows one line above every app until the reader closes it. Closing
  counts for that account in that browser, also after signing out. Another text or `id` shows it to everybody again. Bulwark reads
  the file within seconds, without a restart; an open page follows within 15 minutes. What the file doesn't name keeps
  Bulwark's default. Write it whole (to another name, then rename): from Bulwark 1.25.0 on, a file it can't read stops the webmail.

```json
{
  "organisation": {
    "announcement": {
      "id": "help",
      "severity": "info",
      "text": { "en": "See how to set up your phone: https://help.example.com/help" },
      "fallbackLocale": "en",
      "dismissible": true
    }
  }
}
```

[`tests/help-bar.test.tsx`](tests/help-bar.test.tsx) checks all this on every build.

### One sign-in with a team app

Patch 0005 signs people in to one app of the side bar, an app of your own, and out of it with the webmail. Two settings,
both also known to the app's server; without the secret the app shows its own sign-in form, as it would without the patch:

```env
TEAM_APP_ORIGIN=https://team.example.com
TEAM_PASS_SECRET=<openssl rand -hex 32>
```

- The app is in `defaultSidebarApps` of `policy.json` with `"openMode": "inline"`. Its address there is a page that shows
  nothing of anybody until it has a pass; each frame starts at it, also when a link to the app is opened.
- That page sends its parent `{type: "sylli:team-pass", version: 1, nonce}` (a nonce of 16 to 64 letters, digits, `-` or `_`) and
  gets `{type: "sylli:team-pass-answer", version: 1, nonce}` with `pass`, with `off: true` (no secret here), or with neither (no
  pass: nobody signed in, the mail server didn't answer, or a sign-in without the second factor).
- The pass is `<payload>.<mac>`: base64url JSON `{v, aud, a, t, x, n}` (1, `team`, the address, made and over in milliseconds,
  128 random bits) and its HMAC-SHA256 with the secret. The app's server checks it, and takes each one once.
  [`tests/team-pass-example.json`](tests/team-pass-example.json) is one, for the app's own tests.
- When an account signs out of the webmail, or its session ends, the page calls `POST <app>/api/session/end` with the app's cookie.
  The app answers the webmail's origin (CORS, with credentials) and ends that session. With `NO_THIRD_PARTY_TRAFFIC=true` the
  browser may call it only because the app is in `policy.json`. The app has to be on the same site as the webmail
  (`mail.example.com` and `team.example.com`), or the browser keeps the cookie back.

## Logo

A simple text wordmark for now: `branding/sylli-mail-logo-light.svg` (for light backgrounds),
`branding/sylli-mail-logo-dark.svg` (for dark backgrounds) and `branding/sylli-mail-icon.svg` (square icon,
favicon and home-screen icon). The letters are outlines of [Lexend](https://www.lexend.com/) (SIL Open Font
License 1.1), so they look the same without the font installed; `branding/tools/make-logo.py` regenerates them.

The install pictures (`branding/sylli-mail-screenshot-1280x720.png` and `-540x720.png`), shown when a browser
offers to install Sylli Mail as an app, are the logo above an empty outline of a mail window: no mailbox, no
names. `branding/tools/make-screenshots.py` regenerates them (needs Pillow as well). Bulwark has no setting that
leaves the pictures out: with `PWA_SCREENSHOT_*_URL` set to an empty value the manifest still lists them, and
they answer 404.

## Licence

Bulwark Webmail is Copyright (C) 2025-2026 Bulwark Project Authors, licensed under the GNU Affero General Public
License version 3 only, with an additional permission described in
[its LICENSE](https://github.com/bulwarkmail/webmail/blob/main/LICENSE). The published image contains Bulwark and
is distributed under the [GNU AGPL-3.0](LICENSE). The files in this repository are also under the GNU AGPL-3.0.
"Bulwark" is the name of the upstream project; this build is not made or endorsed by the Bulwark project.
