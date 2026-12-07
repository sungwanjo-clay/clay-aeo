# Account lists (VC and Partners quick filters)

The **Top 20** and **Extended List** buttons on the VC and Partners tab filter to companies on two tabs of the
"Q4 Startup SLG" sheet (file `1Tm0gVgMlO_zDoe6u7hJCdRMxfBMjf7KLGzme3b4QYgw`):

| Button | Tab | Read |
|---|---|---|
| Top 20 | `Top 20` | column A (company name; `Name (domain)` sets the domain) |
| Extended List | `Extended list Dec7 ` | column A company, column B website |

Membership is by domain. Top 20 names get their domain from `Name (domain)`, the previous Top 20, or the extended tab.
Rows without a website are left out and reported. The page reads db `portfolio/lists` when present, else the copy built
in (lib/plg/portfolio/lists.json). The sheet is read only, never edited.

To point a button at another tab, change `LIST_TAB` in lib/plg/portfolio/lists.ts and `TABS` in
scripts/portfolio-lists-extract.py, then rebuild and publish.

## Bi-weekly check (scheduled, 1st and 15th of the month)

Work in a scratch folder `W`.

1. **Code.** `git fetch origin claude/affectionate-noether-v0n9id && git checkout FETCH_HEAD`, `[ -d node_modules ] || npm ci`.
2. **Sheet.** Google Drive connector `download_file_content`, file `1Tm0gVgMlO_zDoe6u7hJCdRMxfBMjf7KLGzme3b4QYgw`,
   `exportMimeType` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`; copy the saved file to
   `W/sheet/slg.xlsx` (its own folder).
3. **Extract.** `python3 -I scripts/portfolio-lists-extract.py W/sheet/slg.xlsx W/tabs.json` (columns A–B only).
   Exit 3 (tab missing, e.g. renamed): stop and report the tab name.
4. **Current copy.** ArtifactData `get` collection `portfolio`, doc `lists` on the dashboard artifact; save the
   document's data to `W/current.json`, or use `-` in step 5 if it doesn't exist.
5. **Build.** `npx tsx scripts/portfolio-lists.ts W/tabs.json W/current.json W/lists.json`.
   Exit 3 (`REFUSED`: wrong header, too few rows, more than 30% of a list removed): don't write; report the reasons.
6. **Write.** Only when step 5 printed `lists: changed`: ArtifactData `set` collection `portfolio`, doc `lists`, from
   `W/lists.json`. When it printed `lists: no change`, write nothing.
7. **Report** one line: `lists: <changed|no change|refused> · Top 20 n (+a −r) · Extended List n (+a −r)`, then the added
   and removed company names and any rows left out.
