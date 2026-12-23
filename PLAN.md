# Plan

A TypeScript project that runs in two places from the same code:

- **A CLI**, run locally with Bun, that downloads your whole OMNY history and prints a good-looking summary.
- **A website** on GitHub Pages, where you drop in your OMNY files and see the same summary, with controls to try other fares and caps.

Once those work, add **OMNY Wrapped** to both.

## Order

Each stage works on its own and is committed in pieces, one commit per separate change.
Everything except Wrapped comes first.
This has only what's left: remove a stage once it's done.

| Stage | What                                                            | Done when                                                            |
| ----- | --------------------------------------------------------------- | -------------------------------------------------------------------- |
| 5     | [Website](#5-website)                                           | Dropping in files on GitHub Pages shows the summary                  |
| 6     | [Download help on the website](#6-download-help-on-the-website) | The site gives the links needed, and tracks which files have arrived |
| 7     | [Fare and cap controls](#7-fare-and-cap-controls)               | Changing a fare or cap updates the results right away                |
| 8     | [More in the summary](#8-more-in-the-summary)                   | Cap progress and cards are in both                                   |
| 9     | [OMNY Wrapped](#9-omny-wrapped)                                 | Both can show a year, defaulting to this year so far                 |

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

Caps are per card.
Transfers and group trips don't count toward them.
OMNY doesn't always follow the 7-day rule, which is what the weekly cap check is for.

## How it's built

- `src/core/`: parsing, combining, fares, caps, and stats.
  No Bun, Node, or browser-page APIs, so both the CLI and the website can use it.
  It returns data, not text. The CLI and website each decide how to show it.
- `src/cli/`: arguments, files, and printing.
- `src/web/`: the website, from stage 5.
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

## 5. Website

- A static site on GitHub Pages, built with `bun build` and deployed by GitHub Actions from `main`.
- Drop in or pick any number of files or folders: zips, `.csv`s, or a mix, overlapping or not.
- List each file with its dates and trip count.
  A bad one shows its error next to it, and doesn't stop the rest.
- **Files never leave the browser**, and the page says so.
  No analytics, and no requests to other sites with anything from the files.
- Draw the graphs as SVG, from the same numbers as the CLI's, including rides, spending, and fare per ride by month and year.
  - Hovering over a column shows its exact numbers, and so does tapping it or moving to it with the keyboard.
  - Label the axes with round numbers, so values are easy to estimate without hovering.
  - Mark partial months, and leave ones without data blank, as in the CLI.
- Optionally remember the files in this browser, off by default, with a button to delete them.
- A button to try it with made-up data, the same as the tests use.
- It works on phones, with a keyboard, and in light and dark mode.

## 6. Download help on the website

The website can't sign in to OMNY (see [Downloading](#downloading)), so start with links:

- Make a link for each piece of the user's history, which they open in the browser where they're signed in to OMNY.
- The user drops the downloaded files back in.
- Show a checklist and an overall progress bar of which pieces have arrived, are empty, or are still missing.
  The page can't see the downloads themselves, so progress comes from the files dropped in.
- After a failed download, the piece stays on the list with its link, and the page explains the likely causes,
  such as being signed out.
- With older files already dropped in, only give links for what's missing.

If that's too much of a chore, a small browser extension could come later.
It would run on OMNY's own site, so it could download everything with real progress bars and retries,
sharing its code with `omny download`.

Don't build a server that handles OMNY sign-ins.

## 7. Fare and cap controls

Mostly for the website, with matching options in the CLI.

- Change the fare, the cap, how many days it covers, and whether weeks start on Monday or the first ride.
- Compare several choices next to each other: total cost, cost per ride, caps hit,
  and how much would be saved or lost against what was actually paid.
- Presets for real choices: each past fare and cap, no cap, Reduced Fare,
  and the old 7-day and 30-day unlimited passes.
- Show the break-even point: how many rides a week a cap or pass takes to be worth it.
- Keep the choices in the URL so they can be shared, but never any ride data.
- Last, a "what if I rode more or less" slider.
  A different cap would change how someone rides, and it has to add or remove rides, so label it as an estimate.

The CLI's `--future-card` savings and `--fare-cap` carry over too.

## 8. More in the summary

In both the CLI and the website:

- **This week's cap:** spent so far, rides left until they're free, and when the week ends,
  as of the newest export.
- **When you ride:** an hour by weekday heatmap.
- **By card:** rides and spending on each, and what splitting rides between cards cost in missed caps.
- **Odd charges:** the weekly cap check's list, with a button to copy it for a message to OMNY.

## 9. OMNY Wrapped

Only after everything above.

`omny wrapped` in the CLI, and a page of its own on the website.
It defaults to this year so far, and can show any other year.

- **Your rides:** total, per day, busiest day, week, and month, and longest streaks with and without riding.
- **When you ride:** the heatmap, a calendar of the year, the most common hour,
  late-night rides, and the earliest and latest rides.
- **Your style:** a label such as "Night Owl", "Commuter", or "Weekend Rider", with the numbers behind it.
- **Money:** total spent, fare per ride, and the cheapest and most expensive weeks.
- **Free rides:** how many, the best capped week, the fastest cap, and how early in a week the cap is usually hit.
- **Compared to last year:** the same dates in both years, so a year in progress is a fair comparison.
- **Share image:** made in the browser, with money and exact times hidden unless turned on.

If part of the year is missing from the exports, say so instead of showing low numbers.

## Decide when we get there

- **Web framework:** probably Preact, since it's small, but settle it at stage 5.
- **Whether to make the browser extension:** after using the links in stage 6.
