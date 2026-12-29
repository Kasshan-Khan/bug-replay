# Bug Replay

See what a user saw before your website broke. **[Try it live](https://bug-replay-six.vercel.app)**, no account needed.

Add one script tag to a website. When a JavaScript error happens there, Bug Replay sends a recording of the
run-up: every click, every change on the page and the stack trace. The dashboard groups the reports by bug
and plays them back, so you can watch the bug happen instead of guessing how to reproduce it.

It does not record video. It records the page's structure and each change to it, then rebuilds the page
from that, so a recording is small and the text in it stays sharp.

**Built with** TypeScript, Node.js (Fastify), PostgreSQL and React. The recorder has no dependencies and is
about 6 kB when compressed.

## Run it yourself

You need Node.js 22.18 or newer, and PostgreSQL or Docker.

```bash
npm install
npm run db        # a private PostgreSQL for this project; or: docker compose up -d
npm run dev
```

1. Open the demo shop at http://localhost:5180. It has a bug planted in it.
2. Add the kettle and the mug, then apply the code `BREW10`.
3. Remove the kettle, fill in a name and email, and place the order. Nothing happens.
4. Follow the link that appears. Sign in with the demo account from
   [server/demo-account.ts](server/demo-account.ts) and watch the replay.

The dashboard is at http://localhost:5181. To use the shop with your own project, open
`http://localhost:5180/?key=` followed by the project's key.

## Privacy

Masking happens while recording, so the real values never leave the browser.

| What | Recorded? |
|---|---|
| Typed text | Masked, unless the field or a parent has `data-replay-unmask` |
| Passwords, card fields, one-time codes, hidden fields | Never |
| Checkboxes, radio buttons, dropdowns | Yes, unless inside `data-replay-mask` |
| Text on the page | Yes, unless inside `data-replay-mask` |
| Anything with `data-replay-block` | Replaced by an empty box |
| Query string and hash of the page's URL | Never |

Links, image addresses and error messages are recorded as they are. Block or mask the ones that contain
personal data.

Recordings are deleted after 90 days. You can delete an issue or a whole project earlier.

## Run it in production

```bash
npm ci
npm run build
NODE_ENV=production DATABASE_URL=postgres://... npm start
```

One process serves the API, the dashboard and the recorder script, and updates the database when it starts.
Put it behind HTTPS, because sign-in cookies are only sent over secure connections. Create your account, then
start it with `SIGNUP=false`, or anyone who finds the address can sign up. Behind a reverse proxy, also set
`TRUST_PROXY=true`, or all visitors share one rate limit. The other settings are in [.env.example](.env.example).

An account can store 50 MB of recordings, and all accounts together 350 MB, which fits a free database. If yours is
larger, raise `ACCOUNT_MB` and `STORAGE_MB`.

With `DEMO=true`, visitors can also try it without an account: they get a guest account for a day and the shop to
break. Real accounts work as usual next to it.

### On Vercel

1. Import the repository. The first deployment has no database yet, so its pages show an error.
2. In the project's Storage tab, create a Neon database and connect it. This sets `DATABASE_URL`.
3. Deploy again, open the site and create your account.

The demo is on there from the start. The environment variable `DEMO` with the value `false` turns it off, and `SIGNUP`
with the value `false` keeps others from creating accounts.

## Tests

```bash
npm test           # recorder, player and server; needs `npm run db`
npm run test:e2e   # shop, server and dashboard together in a real browser; stop `npm run dev` first
npm run bench      # what the recorder costs a page, in milliseconds and memory
```

The first run of the browser tests needs `npx playwright install chromium`.

## Where things are

| Folder | Contents |
|---|---|
| `src/recorder` | The script that runs on websites |
| `src/player` | Rebuilds and plays a recording |
| `src/shared` | The recording format and the safety rules both sides use |
| `server` | API and database |
| `dashboard` | React app |
| `demo` | The shop with the planted bug |

[How it works, and why](docs/design.md)

## Known limits

- Shadow DOM, iframes, canvas and video content are not recorded.
- Images and fonts load from the original site. They are missing if it has removed them, and fonts also if it does not
  share them with other sites.
- CSS rules that a script adds are recorded, but not when it edits a rule in place.
- Hover effects are not replayed.
- Stack traces of minified code are shown as they are. There is no source map support yet.
- There is no "forgot password" and no email of any kind.
