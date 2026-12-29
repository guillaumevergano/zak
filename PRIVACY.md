# Privacy

Zak is a browser that stays on your computer. It has no analytics and no telemetry, and you can
browse without an account: we (the Zak authors) don't learn what you visit or how you use Zak.

One feature needs a **Zak account**: recording your screen, and sharing those videos by a link. We
then keep your e-mail address and the videos you choose to share. See [Zak account and shared
videos](#zak-account-and-shared-videos).

*Last updated: December 17, 2026.*

## What stays on your computer

Zak keeps its data in its profile folder (`~/Library/Application Support/Zak` on macOS,
`%APPDATA%\Zak` on Windows). We never receive:

- your history, download list, favorites, open tabs and settings;
- cookies, site data and cache, as in any browser;
- saved passwords, encrypted with your system's keychain (macOS Keychain, Windows DPAPI);
- crash reports: if Zak crashes, Chromium writes a report in the `Crashpad` folder of the profile.
  Nothing is uploaded. When you use **Help → Report a problem…**, Zak opens a GitHub issue
  prefilled with your Zak version and operating system, which you can edit before sending it.

Private windows keep nothing: no history, no download list, no session, and their cookies and site data are deleted
when the window closes.

## What Zak downloads, and from where

Besides the sites you visit, Zak itself connects to a few services. None of these requests carry
your history, the pages you visit or any identifier of yours.

| What | Server | When |
|---|---|---|
| Updates | GitHub Releases (`github.com`) | shortly after launch, then every 6 hours (installed builds only) |
| Widevine module, to play Netflix and other DRM-protected videos | Google (Chromium's component updater) | first launch, then when Google updates it |
| Ad and tracker filter lists (EasyList, EasyPrivacy, uBlock Origin lists) | GitHub (`raw.githubusercontent.com`, Ghostery's mirror) | first launch, then from a local cache |
| Phishing and malware lists (OpenPhish, PhishTank, URLhaus, via the malware-filter project) | GitLab Pages (`malware-filter.gitlab.io`), Cloudflare Pages as a fallback | every 12 hours |
| Chrome extensions you install, and their updates | Google (Chrome Web Store) | when you install one, then periodically |
| "On this day" and "Did you know?" on the new tab page | Wikipedia (Wikimedia) | only if you choose them in Settings; no cookies are sent |

**Dangerous sites are checked on your computer.** Unlike Google Safe Browsing, Zak downloads the
whole lists and compares addresses locally: the pages you visit are never sent to anyone. You can
turn this protection off in Settings → Security.

## Only when you ask

- **Search**: what you type in the address bar goes to the search engine you chose in Settings
  (Google by default), like in any browser. Suggestions come from your own history and favorites.
- **Translate a page** (right-click → Translate) opens the page through Google Translate, which
  then receives its address.
- **Translate a selection** (right-click on selected text → Translate into…) sends that text, and
  nothing else (no cookies), to Google Translate. You can turn translation off under Zak tools on
  the Extensions page.
- **Screenshots** (File → Take a screenshot…) never leave your computer: the image is copied to
  the clipboard and saved in your downloads folder.
- **Screen recordings** are saved in your downloads folder and listed on the Recordings page.
  Recording needs a Zak account, but the video itself stays on your computer until you click
  **Share a link**: see the next section.
- **Colors** (eyedropper, brand kits) never leave your computer; a brand kit keeps the logo and
  icon fetched from the site itself.
- **Resources** (pages, posts and repositories you save) are kept in your profile folder, with their
  pictures, your tags and your note. Saving a link loads that page in the background, without your
  cookies. A copy only leaves your computer when you click **Create an online link**: see the next
  section. An AI agent you connected can read them: see *AI agents* below.
- **AI assistant** (the panel on the right): nothing is sent until you ask a question. Your question,
  the conversation so far, and the text of the pages shown as attached with the names of their links and
  buttons (folded ones too), then go to the provider you
  chose, through its own command-line tool and your own account: OpenAI (ChatGPT / Codex), or Google
  (Gemini) in Zak 0.4.0 and 0.4.1. Their privacy policies apply. The page you're on is attached by default, except in
  private windows; one click in the panel leaves it out. Conversations are kept in your profile folder, and you
  can delete them in the panel; those of private windows stay in memory only. When you ask it to download
  a page's documents, Zak fetches them from the site itself once you confirm; the files are not sent to
  the provider.

## Zak account, shared videos and online resources

You need a Zak account to record your screen, to share a video and to put a resource online. Nothing else in Zak asks for one.

**Your account.** There is no password: you type your e-mail address and we send it a 6-digit code.
On our server we keep:

- your e-mail address, from the moment you ask for a code;
- your plan (free or premium), and when you created the account and last signed in;
- which copies of Zak are signed in. Each makes a random key on your computer; we only keep its
  fingerprint (a hash), not the key;
- to limit abuse, a hash of the shortened IP address a copy of Zak first signed in from, and that
  codes were asked from.

We use the address to sign you in and to find your shared videos on your other computers. We don't
sell it. The code is sent by [Postmark](https://postmarkapp.com/privacy-policy), our e-mail provider,
which therefore handles your address and that message.

Your computer also keeps your e-mail address and plan in the profile folder, so that recording works
offline; signing out removes them. Zak contacts hellozak.com, with this computer's key, when you sign
in or out, start a recording while signed out, open the list of your recordings (to read your limits
and view counts), and share or stop sharing a video.

**Videos you share.** When you click **Share a link**, Zak uploads that video and its first picture
(the preview) to our storage, at Cloudflare (R2). We also keep its title (the file's name), length,
size and date. **Anyone who has the link can watch it**, at `hellozak.com/v/…`, without an account:
only share what you are happy for them to see.

**Resources you put online.** When you click **Create an online link** and confirm, Zak sends the copy
(its text, pictures, title, author and original address) to our server and storage. Your note and
your tags are not sent. **Anyone who has the link can read it**, at `hellozak.com/r/…`. We don't
count its readers. **Take offline**, or deleting the resource, deletes that copy from our servers.

**People who watch.** We count views without cookies: one per viewer, per video and per day. A
viewer is a hash of their shortened IP address, their browser and the day, so it can't be followed
from one day to the next. Our web server also keeps an access log, with shortened IP addresses.

**Deleting.**

- **Stop sharing** (or removing the video from your list of recordings) deletes the video, its
  preview and its views from our servers, and the link stops working. The file on your computer stays.
- **Signing out** doesn't delete anything on our servers: your account keeps its videos, and their
  links keep working.
- **Deleting your account**: Zak has no button for it yet. Stop sharing your videos and take your
  resources offline, then write to
  [team@hellozak.com](mailto:team@hellozak.com), and we'll delete the account and its e-mail address. You can ask
  the same way for a copy of what we keep about you, or to correct it.

## AI agents (MCP)

If you turn on *Let Claude Code or Codex drive Zak*, Zak listens on your computer only
(127.0.0.1), behind a secret token, for the agent you connected. That agent can see your open tabs
(titles and addresses), favorites and settings, and act on them, and read the resources you saved
(their copy, tags and note); never the content of any other page, your
history, passwords or cookies. What the agent does with what it sees is governed by that agent's
own privacy policy. It is off by default.

## Extensions

Chrome extensions you install run with the permissions they ask for, as in Chrome. Their privacy
policies are their own.

## Questions

Write to [team@hellozak.com](mailto:team@hellozak.com), in particular about your account or your
personal data (write from the address of your account, so we know it's yours). For anything else,
you can also open an issue on [GitHub](https://github.com/guillaumevergano/zak/issues), which is
public. To report a security
problem privately, see [SECURITY.md](SECURITY.md).
