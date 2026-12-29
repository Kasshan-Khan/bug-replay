# How it works, and why

```
website                     server                       dashboard
recorder ──── report ────>  check, group, store  ────>  issue list, player
src/recorder  (JSON)        server + PostgreSQL          dashboard + src/player
```

A report is one snapshot of the page plus a list of timed events. The format is in
[events.ts](../src/shared/events.ts).

## Recording changes

Every DOM node gets a number. The snapshot describes the whole page, and later events refer to nodes by
number: remove 12, insert this before 40, set the text of 7.

The browser reports changes through `MutationObserver`, but its records cannot simply be stored. They
arrive in batches after the fact. If a script adds a node, moves it and changes its text, we get three
records but can only see the final state. Replaying the records one by one would insert the finished node
three times over, or next to a neighbour that is not there yet.

So the records only tell us **which nodes were touched**. For those nodes we write down the difference
between the previous batch and the page as it is now:

1. Remove every touched node the player already has. A move is a removal plus an insertion.
2. Insert the nodes that are on the page now, **last one first**. Each insertion names the sibling it goes
   before, and working backwards guarantees that this sibling already exists.
3. Set changed attributes and text.

See [dom-recorder.ts](../src/recorder/dom-recorder.ts).

### How we know it is right

The test makes thousands of random changes (moving, wrapping, detaching, toggling privacy marks) and after
each batch checks that the replayed page equals a brand-new snapshot of the real one. It found a bug that
the hand-written tests had missed: attribute changes were applied to elements that are only placeholders.
A failure prints a seed that reproduces it.

## Changes that fire no event

`input.value = ""` changes what the user sees without a DOM change or an event. Some tools replace the
browser's built-in `value` setter to notice this. That can clash with the page's own code, so we compare
form fields with their last recorded state instead, at most ten times a second and always right before an
error is recorded.

## Remembering only the recent past

Keeping everything would fill up memory, but old events cannot just be dropped: each one builds on those
before it. So events older than a minute are merged into the snapshot. Removing node 12 from the recording has
the same effect as removing it from the page, and the snapshot moves forward in time without looking at the
page again. A report is that snapshot plus the last minute of events.

The first version took a fresh snapshot of the page every 30 seconds instead. That was simpler, but it had to
read the whole page in one go. On a slow phone, a large page stopped responding for about 95 ms each time.
Reading it in parts is no way out, because the page can change between two parts. The recording cannot, so
merging is done in small pieces while the browser is idle.

- A piece ends in the middle of an event at times. Before a report is made, that event is finished first.
- If the browser is never idle, a few milliseconds of merging happen every two seconds anyway. Past 16,000
  events, each new one pushes out the oldest.
- Merging has to do exactly what the player does. The test with random changes also merges at random moments,
  and still expects the page that a brand-new snapshot would give.

Fresh snapshots had also picked up a few things that no event announces: a stylesheet that has finished loading,
CSS rules added by a script, and the size of blocked areas. These are now compared with their last recorded
state, once a second at most, and right before an error is recorded.

See [history.ts](../src/recorder/history.ts).

## What it costs the page

`npm run bench` opens the same page with and without the recorder and lets the two take turns. These are
medians for a large page of 8,000 elements, on a laptop (Core i5-13420H) and with its processor slowed down
4 times, which is roughly a mid-range phone.

| | Laptop | 4 times slower |
|---|---|---|
| Starting | 18 ms | 156 ms |
| Changing one text | below 1 ms, and 1 ms later | 1 ms, and 5 ms later |
| Adding 1,000 table rows | 12 ms, on top of 24 ms | 111 ms, on top of 231 ms |
| ... and later | 5 ms, in steps of up to 4 ms | 45 ms, in steps of up to 6 ms |
| Making a report, only after an error | 8 ms | 45 ms |
| Memory | 2.7 MB | 2.7 MB |

"Later" is everything that can wait: comparing form fields and stylesheets, and merging old events.

Starting reads the whole page once. When the script comes first in the page, as the setup page says, there is
almost nothing to read yet.

Measuring paid off at once. Adding 1,000 rows to a table of 10,000 took 200 ms, and 26 ms after two changes:

- New nodes were sorted with `compareDocumentPosition`. For two siblings, the browser may walk through all the
  siblings before them to answer. Following `nextSibling` from each new node gives the order without sorting.
- Every new element was asked for its scroll position, which makes the browser calculate the layout early.
  Now only elements that have been scrolled are asked.

## Not trusting the recording

Once reports arrive over the internet, anyone can send a forged one. Opening it must not run their code in
the developer's browser, so there are three layers:

1. The player drops scripts, event handlers and `javascript:` links, even though the recorder already did.
2. The replay runs in an iframe without permission to run scripts.
3. A content security policy inside that iframe blocks everything except images, media, fonts and styles.

## Never breaking the host page

Every recorder callback is wrapped. If the recorder itself fails, it stops and logs a warning, and the page
carries on.

## Delivering a report

Reports go to another site than the page they come from, often while that page is being closed.

- **No preflight.** For most requests to another site, browsers ask that site for permission first. That
  extra round trip does not survive the page closing. Plain bytes without special headers are exempt, so
  reports are sent that way, and the server recognises compressed ones by their first two bytes.
- **Leaving the page.** `sendBeacon` hands the report to the browser, which sends it after the page is gone.
- **No connection, or too large for that.** The report is kept in the browser and sent on the next visit.
- **Sent twice.** The recorder gives each report an id, and the server counts an id only once.

See [transport.ts](../src/recorder/transport.ts).

## Grouping errors

A bug that hits 500 users should be one line in the list, not 500. Reports are grouped by a fingerprint of
the error message and the top three functions on the call stack, without what changes between users or
releases: numbers, ids, quoted values, line numbers, and the hashes that bundlers put in file names.

This is a judgement call. Too strict splits one bug into many, too loose hides one bug behind another. Known
weak spots: minifiers rename functions in each release, and browsers word the same error differently.

See [fingerprint.ts](../server/fingerprint.ts).

### Many reports at the same moment

A new bug in a popular page arrives many times at once. "Look for the issue, create it if missing" would let
two requests both find nothing and create it twice. `insert ... on conflict do update` makes it one step in
the database. It also locks that issue's row until the transaction ends, so counting, reopening and deleting
old recordings cannot interfere with each other. Reports for *different accounts* do not wait for each other.

A test sends 60 reports at once and expects one issue with a count of 60.

## Storing recordings

Recordings are kept in PostgreSQL, compressed, and sent to the dashboard in that form for the browser to
unpack. Only the newest 20 per bug are kept, while the count includes all of them. This caps what one bad
bug can cost. The key in the script tag is public, so someone could also invent endless different bugs. A project
therefore keeps its 1,000 most recent ones. With many projects, a file store such as S3 would be cheaper. For now,
one database is easier to run, and a report and its recording can never get out of step.

Anyone can sign up, so an account has 50 MB, and all accounts together have 350 MB. The first limit keeps one user from
taking the space of the others. The second keeps the database from filling up, because then nobody could even sign in.
Past either limit only recording stops, and the dashboard says so. To keep reports that arrive together from slipping
in under the limit, those of the same account wait for each other for the few milliseconds it takes to store one.

See [storage.ts](../server/storage.ts).

Recordings show what real people did, so they should not be kept for longer than they are useful. Once a day, the
server deletes those older than 90 days, bugs that have not been back since, and expired sessions and guests. On
Vercel, where nothing runs between visits, a cron job asks for this by opening `/api/clean-up`. Anyone else may do
the same, because it only deletes what has expired anyway.

## The issue list

"Skip the first 2,500 rows" makes the database read and discard them, so later pages get slower. Each page
instead continues after the last issue of the previous one, using an index in the same order as the list.
With 200,000 issues, page 1 reads 4 blocks and page 100 reads 5. It also means that issues moving to the top
while someone is paging do not cause repeats.

See [issues.ts](../server/routes/issues.ts).

## Who can do what

- **The key in the script tag is public.** It can only send reports. Reports are checked field by field,
  limited in size before *and after* unpacking (a tiny file can unpack to gigabytes), limited per address,
  and optionally accepted from chosen websites only. That last check relies on a header that browsers set
  truthfully but other programs can fake, so it stops mix-ups, not a determined attacker.
- **Everything else needs a session.** Each query includes the owner, and another user's data gives the same
  "not found" as data that does not exist. One test tries every address as a visitor and as another user.
- **Passwords** are hashed with scrypt. **Session tokens** are random, stored only as a hash, and kept in a
  cookie that scripts cannot read and other sites cannot use. Unlike a signed token (JWT), a session ends for
  good when the user signs out.

## The public demo

Visitors should be able to try everything without signing up. One shared demo account would be simple, but every
visitor would see the recordings of all others, and anyone could fill them with junk. So each visitor gets a guest
account of their own with one click. It is a normal account in the same database, only without an email address or
password. It expires after a day and is then deleted together with its recordings.

Anyone can create guests, so they have limits that real accounts do not have: 50 guests, and 30 reports or 3 MB for
each. Even if someone uses all of that up, it is 150 MB, about a third of a small free database. The rest is left to
the real accounts. When guest 51 arrives, the oldest one is deleted. A new visitor always gets in, at the price that
a flood of guests could push out others.

The first version allowed 100 kB per report. That was plenty for the shop, but not for other websites: a page of
documentation came to 102 kB, and its reports were refused. A report may now take 1 MB, and the total is what counts.
Reports of the same guest wait for each other while it is checked, or several arriving together would all still fit.

See [demo.ts](../server/routes/demo.ts).

On Vercel, the server is frozen between visits. A database connection that was left open is dead when it wakes
up, and the next visitor would get an error. There, every connection is closed after one use.

Waking up also takes time, and a website waits for the recorder before it shows anything. So Vercel keeps the
recorder and the files of the dashboard at the edge of its network until the next deployment, and hands them out
without asking the server.

The first deployment did not start, although every test passed. Vercel differs from plain Node.js in two ways:

- `require()` of an ES module fails there. Two small packages deep in the dependencies are ES modules only, so
  `overrides` in package.json holds them back.
- It takes the server over when `listen()` is called and starts it only after `main.ts` has finished. Waiting for the
  server to listen, as is usual, means waiting forever.

[A test](../tests/server/start.test.ts) now starts the server the way Vercel does.

## Open questions

- **Starting late.** A recorder that starts on a large, finished page reads it in one go, which slow phones notice.
- **Rate limits are kept in memory.** With several server processes, each would count on its own.
- **Minified code.** Uploading source maps would give readable stack traces and steadier grouping.
