# Plan

A TypeScript project that runs in two places from the same code:

- **A CLI**, run locally with Bun, that downloads your whole OMNY history and prints a good-looking summary.
- **A website** on GitHub Pages, where you drop in your OMNY files and see the same summary, with controls to try other fares and caps.

Both also have **OMNY Wrapped**, a look back on a year of rides.

Everything planned is done. What's left is under [Decide when we get there](#decide-when-we-get-there).

## What we know about OMNY

### Exports

- An export is a zip with `trip_history.csv` and `meta.txt`.
  `meta.txt` has the requested dates, with `From` as the later one.
- The columns are the reference, card, time, mode, product type, and fare.
  There are **no stations or routes**, so nothing can be shown about places or distance.
- Older exports have UTC times with an offset.
  Newer ones have New York times without one.
- Free transfers are `Free Transfer` in older exports, and `Stored Value` for $0.00 in newer ones.
- Reference and card numbers are the same in every export checked, so overlapping exports can be combined exactly.
- An export with no trips has a header and a blank line.

### Downloading

Checked on 2026-12-23, without signing in unless noted:

- `https://omny.info/download-history/csv/Trips` takes a start and end date in its query.
  In a signed-in browser, each download was limited to about a year,
  but the start could be years ago, although the site suggests otherwise.
- Signed out, it redirects to `/signin` with an error message, so an expired session is easy to detect.
- It sends no `Access-Control-Allow-Origin`, rejects preflight requests,
  and has `Cross-Origin-Resource-Policy: same-origin`.
  **So a website on another domain can't sign in to OMNY or download from it.**
- The site uses reCAPTCHA and Imperva.
  Signing in with an email and password in a browser window that the CLI controls works. Don't try to get around either one.
- Google refuses to sign in there, since a program controls the browser.
  A normal window works, but closing it ends the session, so it can't be handed over to the CLI.
  `omny download --my-browser` is for that: it only opens links in the user's normal browser.
- A session seems to last about an hour.
- It fails with an error 500 now and then, and a year can take most of a minute.
- An older export can be missing trips that OMNY has now.
  In the one seen, they were all on one card that wasn't in that export at all,
  so it may have been added to the account later. `omny download --all` gets them.

### Fares and caps

| From       | Fare  | Weekly cap | Week                       |
| ---------- | ----- | ---------- | -------------------------- |
| 2019-05-31 | $2.75 | None       |                            |
| 2022-02-28 | $2.75 | $33        | Monday to Sunday           |
| 2023-08-20 | $2.90 | $34        | 7 days from the first ride |
| 2026-01-04 | $3.00 | $35        | 7 days from the first ride |

Fair Fares and Reduced Fare cost the same, half as much:

| From       | Fare  | Weekly cap |
| ---------- | ----- | ---------- |
| 2022-02-28 | $1.35 | $16.50     |
| 2023-08-20 | $1.45 | $17        |
| 2026-01-04 | $1.50 | $17.50     |

The cap is always half of the full one.
Exports don't say which rides have them, but the fares do:
the cap never leaves exactly half a fare to pay for a full-fare ride.
So they're found from the fares, for each card, and there's no setting for them.
The two programs can't be told apart.
We haven't seen a real export with half fares yet.

Caps are per card.
Transfers and group trips don't count toward them.
OMNY doesn't always follow the 7-day rule, which is what the weekly cap check is for.

## How it's built

- `src/core/`: parsing, combining, fares, caps, and stats.
  No Bun, Node, or browser-page APIs, so both the CLI and the website can use it.
  It returns data, not text. The CLI and website each decide how to show it.
- `src/display/`: how to write dates, money, the numbers in graphs, and the facts in Wrapped, the same in both.
- `src/cli/`: arguments, files, and printing.
- `src/web/`: the website, at <https://kkysen.github.io/omny-summary/>.
  - It's static, built with `bun run build`, and deployed by GitHub Actions from `main` once the checks pass.
  - The version in the corner is `major.minor` from `package.json`, then the number of commits,
    so every push has a new one. `scripts/build.ts` fills it in.
  - Its logo, `src/web/icon.svg`, is drawn from a photo by Blair Lorenzo of [ETA](https://www.etany.org/),
    from ETA's report on monthly passes.
  - A service worker (`src/sw/`) saves the website itself, so an open page can say when there's a new version,
    and only reloads to it on a tap. It never sees the user's files. It also makes the page open offline.
  - It uses Preact, since the fare and cap controls update the page a lot, and it's small.
  - **Files never leave the browser**, and the page says so.
    No analytics, and no requests to other sites with anything from the files.
    Its `Content-Security-Policy` blocks them too.
  - It can't sign in to OMNY (see [Downloading](#downloading)), so it only gives links for the parts that are missing,
    which open in the browser where the user is signed in.
    It can't see the downloads either, so progress comes from the files added.
    Don't build a server that handles OMNY sign-ins.
  - Choices can be in its address, so they can be shared, but never anything from the files.
  - It has to work on phones, with a keyboard, and in light and dark mode.
  - Its tests run the built website in a real browser, with `Bun.WebView`.
- Wrapped only counts days that the exports cover, since the first trip,
  and says what's missing instead of showing low numbers.
  Its image to share has no money, exact dates, or times unless they're turned on.
- Graphs, tables, and the whole summary can be saved as SVG and PNG images, made in the browser.
  There's no link to share results, since that would mean uploading them or putting them in the address.
  - A saved image is a copy of what's shown, with only the attributes that it needs,
    so nothing that can't be seen, such as labels or columns out of view, is hidden in it.
  - Tables, calendars, and other HTML are drawn from where the browser put each part (`src/web/drawing.ts`),
    so there's no other version of them to keep the same.
  - The summary's image never has card or reference numbers, or single rides.
    Money, exact dates, hours, and half fares are on it unless they're turned off,
    and turning one off also leaves out what would show it.
- Cards can be left out, such as ones that family members use.
  The exports still cover the same dates without them.
  `omny cards` saves the choice in the settings, and the website remembers it only along with the files.
  The website remembers files unless that's turned off, only in the browser.
  It's never in the website's address, since it's from the files.
- Wrapped's busiest week is any 7 days in a row.
  Its busiest day and week can start at another hour, such as 4 AM, but nothing else in it does.
- The graphs of each day use the same hour as Wrapped's busiest day.
  Weeks, months, and years still start at midnight, so they match OMNY's.
- Card numbers are never shown whole, and `--json` leaves them out, so the results are safer to share.
- A cap or pass has a text form, such as `$35/7 days at $3.00`,
  which the website's address uses, and a form to show, such as `$3 fare, $35/7 days`.
  `--fare-cap` takes either.
  It lasts for a number of days from the first ride, or for each calendar month, as in `$135/month`.
- Money is whole cents, never floating-point dollars.
- Times are New York local times without an offset, as in the newer exports.
  Don't use `Date` for them, since it would apply the computer's own time zone.
- Use what Bun has built in for as much as possible, and add a package only when Bun can't do the job.
- Run the CLI from source.
  Compiling it isn't noticeably faster, but reconsider it if we distribute the CLI, so people don't need Bun installed.
- The original exports are the source of truth, kept in one folder. Anything combined from them can be rebuilt.
  Never delete one without asking.
- The repo is public, so **never commit real exports**.
  Tests use made-up trips, which can be based on real ones:
  keep the patterns that matter, such as a week's order of rides and fares,
  but change the dates and times, and make up the card and reference numbers.

## Decide when we get there

- **Whether to make a browser extension:** after using the website's download links, if they're too much of a chore.
  It would run on OMNY's own site, so it could download everything with real progress bars and retries,
  sharing its code with `omny download`.
