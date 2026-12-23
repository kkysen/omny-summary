# Plan

Turn `omny-summary.py` into a TypeScript project that runs in two places from the same code:

- **A CLI**, run locally with Bun, that downloads your whole OMNY history and prints a good-looking summary.
- **A website** on GitHub Pages, where you drop in your OMNY files and see the same summary, with controls to try other fares and caps.

Once those work, add **OMNY Wrapped** to both.

## Order

Each stage works on its own and is committed in pieces, one commit per separate change.
Everything except Wrapped comes first.

| Stage | What                                                                    | Done when                                                            |
| ----- | ----------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 0     | Fix the Python script                                                   | Done                                                                 |
| 1     | [Port to Bun and TypeScript](#1-port-to-bun-and-typescript)             | Its numbers match the Python script's on every export                |
| 2     | [Prettier CLI](#2-prettier-cli)                                         | The summary is easy to read, and works in a pipe                     |
| 3     | [Organize the exports](#3-organize-the-exports)                         | One folder holds the whole history, and adding a file is one command |
| 4     | [Download everything from the CLI](#4-download-everything-from-the-cli) | One command gets the whole history, and can resume after a failure   |
| 5     | [Website](#5-website)                                                   | Dropping in files on GitHub Pages shows the summary                  |
| 6     | [Download help on the website](#6-download-help-on-the-website)         | The site gives the links needed, and tracks which files have arrived |
| 7     | [Fare and cap controls](#7-fare-and-cap-controls)                       | Changing a fare or cap updates the results right away                |
| 8     | [More in the summary](#8-more-in-the-summary)                           | Cap progress, trends, and cards are in both                          |
| 9     | [OMNY Wrapped](#9-omny-wrapped)                                         | Both can show a year, defaulting to this year so far                 |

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
- The site uses reCAPTCHA and Imperva, so a sign-in form in the CLI probably won't work either.
  Sign in through a real browser window instead, and don't try to get around either one.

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

## 1. Port to Bun and TypeScript

A straight port, with no new features, so any difference is a bug.

- One package with three parts:
  - `src/core/`: parsing, combining, fares, caps, and stats.
    No Bun, Node, or browser APIs, so both the CLI and the website can use it.
  - `src/cli/`: arguments, files, and printing.
  - `src/web/`: the website, from stage 5.
- `src/core/` returns data, not text. The CLI and website each decide how to show it.
- Money is whole cents, never floating-point dollars.
- Times are New York local times without an offset, as in the newer exports.
  Don't use `Date` for them, since it would apply the computer's own time zone.
- Input can be zips, `.csv`s, or a mix, in any order, overlapping or not.
  Zips with several exports inside work too.
- A bad file gives an error that names the file and says what's wrong with it.
- Strict TypeScript, with outside data checked when it's read.

**Tools**

Use what Bun has built in for as much as possible, and add a package only when Bun can't do the job.
Bun 1.5 has:

| For                                | Use                                                         |
| ---------------------------------- | ----------------------------------------------------------- |
| Type checking                      | `bun check`                                                 |
| Linting                            | `bun lint`, with `--type-aware`                             |
| Formatting                         | `bun fmt`                                                   |
| Tests                              | `bun test`, with `--coverage`                               |
| Running from source                | `bun run`                                                   |
| A standalone CLI, only if worth it | `bun compile`, which compiles ahead of time to machine code |
| Building the website               | `bun build`, with `--target=browser`                        |

- Run the CLI from source by default.
  Time it against `bun compile` once the port works, and compile only if that's noticeably faster for us.
  It's experimental, so if we use it, check that its output matches running from source.
- If we distribute the CLI later, reconsider compiling it then, so people don't need Bun installed.
- Pin the Bun version, so these work the same locally and on GitHub Actions.

**Tests**

- The repo is public, so **never commit real exports**.
  Tests use made-up trips, which can be based on real ones:
  keep the patterns that matter, such as a week's order of rides and fares,
  but change the dates and times, and make up the card and reference numbers.
- Cover both time formats, overlaps, gaps, empty exports, the repeated hour when daylight saving time ends,
  each fare and cap change, and each kind of weekly cap difference.
- Compare with the Python script on real exports locally, using a script that reads them from outside the repo.
- Run `bun check`, `bun lint`, `bun fmt --check`, and `bun test` on GitHub Actions.

Remove `omny-summary.py` once the numbers match.

## 2. Prettier CLI

- Group the output into sections: overview, rides, money, weekly cap, and fare cap comparisons.
- Use color, aligned tables, and bars.
- Fit the terminal's width, and look right in light and dark ones.
- Without a terminal, or with `$NO_COLOR` set, print plain text.
- `--json` prints the data for other programs.
- `--from` and `--to` limit the dates.

## 3. Organize the exports

- Keep every export in one folder, named by its first and last trips:
  `trip_history 2024-08-19 to 2025-08-13.zip`.
- Default to a standard data folder, with a setting to use another, such as one in OneDrive.
- `omny import <files>` checks each file and copies it in under the right name.
  It never changes or deletes the originals, and skips ones already there.
- `omny status` lists what the exports cover, any gaps, and how old the newest one is.
- With no files given, `omny summary` uses that folder.
- Keep the original zips as the source of truth. Anything combined from them can be rebuilt.
- Pointing out exports that others fully cover is fine, but never delete one without asking.

## 4. Download everything from the CLI

`omny download` gets the whole history, or whatever is missing from the folder.

**Signing in**

- Open a real browser window at OMNY's sign-in page, let the user sign in, then download through that session.
- Never ask for the password or see it.
- Keep the session in its own browser profile, so later downloads don't need a new sign-in until it expires.
  `omny sign-out` deletes it.
- It has to work on WSL, where the browser may be the Windows one.

**Downloading**

- Split the time since 2019-05-31 into pieces of at most a year that overlap by a day.
- Skip pieces the folder already covers, except the newest, which gets new trips.
- Go newest first, so the most useful data arrives first.
  Don't stop at an empty year, since an older one may still have trips.
- Download one at a time, to be polite to OMNY.

**Progress and errors**

- Show overall progress, and each piece as waiting, downloading, retrying, done, empty, or failed,
  with its trip count and time taken.
- Retry timeouts, dropped connections, and server errors, waiting longer each time, up to a limit.
- If the session expires, ask the user to sign in again, then continue from there.
- Check every file before keeping it: a real zip, the dates that were asked for, and readable trips.
  A sign-in page saved as a zip has to be an error.
- Write to a temporary name, then rename, so a partial file never looks finished.
- One failed piece doesn't stop the others.
  At the end, list what failed and why, and running it again tries only those.

## 5. Website

- A static site on GitHub Pages, built with `bun build` and deployed by GitHub Actions from `main`.
- Drop in or pick any number of files or folders: zips, `.csv`s, or a mix, overlapping or not.
- List each file with its dates and trip count.
  A bad one shows its error next to it, and doesn't stop the rest.
- **Files never leave the browser**, and the page says so.
  No analytics, and no requests to other sites with anything from the files.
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
sharing its code with stage 4.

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

The Python script's `--future-card` savings and `--fare-cap` carry over too.

## 8. More in the summary

In both the CLI and the website:

- **This week's cap:** spent so far, rides left until they're free, and when the week ends,
  as of the newest export.
- **Trends:** rides, spending, and fare per ride by month and year.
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
- **Browser automation for `omny download`:** try it on WSL with Windows Chrome before choosing, at stage 4.
- **Whether to make the browser extension:** after using the links in stage 6.
