# Daily creator sheet pull (Content insights tab)

The creator program's placements and the team's creator decisions live in the **Creator_Roster** Google Sheet
(tabs README, Creators, Placements, Candidates). Every morning this job pulls it from Drive and rebuilds
`youtube/creators` on the PLG dashboard artifact, before the 5:37 saved-views refresh.

Sheet: Drive file `1mtQ8uTUs7KzQIs1C_BsdkdGGv8wJt3ZCb3YN3wUfrCA` · Artifact: https://claude.ai/artifact/R2pMQF57g3idB4EvtazAeC

Work in a scratch folder `W`. Never print credentials or paste sheet rows into chat.

1. **Code.** In the repository: `git fetch origin claude/affectionate-noether-v0n9id && git checkout FETCH_HEAD`.
2. **Current copy.** `ArtifactData` `list` of collection `youtube`, `out_dir` = `W/prev` (note the `version` of
   `creators` and each `creators-thumbs-<i>`). A listing comes back in pages: while the result has a `next_cursor`, `list` again with `query.cursor` set to it (same `out_dir`) until it has none.
3. **Pull the sheet.** Google Drive connector: `get_file_metadata` on the file (note `modifiedTime`), then
   `download_file_content` with `exportMimeType` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`.
   It saves the workbook to a local file and gives its path: copy it to `W/sheet/roster.xlsx` (a new, empty folder).
   If Drive refuses or the connector isn't there, go to step 6 and report `sheet: not pulled (<reason>)`.
4. **Read it.** `python3 -I scripts/creators-from-sheet.py W/sheet/roster.xlsx W/export.json <modifiedTime>`. Exit 3
   means the sheet was refused (missing tab or column, no rows): write nothing from it, go to step 6 and report the
   reason it printed so someone can fix the sheet.
5. **Sync.** `NODE_USE_ENV_PROXY=1 node scripts/sync-creators.mjs W/export.json --prev W/prev/youtube/creators.json`.
   Exit 3 means the sheet lists under 70% of the current placements: write nothing, go to step 6, and report it (only
   rerun with `--force` when a person confirms the rows were removed on purpose). Otherwise skip to step 7.
6. **Fallback** (the sheet couldn't be used): refresh the YouTube side from the current copy instead,
   `NODE_USE_ENV_PROXY=1 node scripts/sync-creators.mjs W/prev/youtube/creators.json`. The placement list stays as it
   was; the health check flags the sheet once 3 days pass without a pull.
7. **Write.** `ArtifactData` `batch`: `set` each `youtube/creators-thumbs-<i>` from `dist/creators/creators-thumbs-<i>.json`
   for i < the `thumbParts` in `dist/creators/creators.json` (ignore leftover higher-numbered files), then
   `youtube/creators` from `dist/creators/creators.json` **last**, each with `if_version` from step 2 (omit it for a
   part that doesn't exist yet). Batches under 1 MB (about 3 thumbnail parts each).
   Then copy the same files to Snowflake's feed: `NODE_USE_ENV_PROXY=1 node scripts/push-docs.mjs creators dist/creators`
   (env `AEO_SUPABASE_URL`, `AEO_SUPABASE_KEY`, `PLG_DOCS_WRITE_KEY`). Exit 3: report `snowflake feed: not written (<reason>)`;
   the artifact write above still counts.
8. **Report** one line: sheet pulled (edited when) or why not, placements, team decisions, candidates, written or not.

The daily saved-views refresh (docs/cache-refresh.md step 2) skips its own creator refresh when `youtube/creators`
was fetched in the last 12 hours, so the two jobs don't repeat the YouTube calls.

Tests: `npm run test:creators` (sheet edits people make by hand, refusals, the row-drop guard) runs with
`npm run test:e2e`.

## Snowflake feed (PLG Weekly Metrics Streamlit app)

The Streamlit version of the dashboard reads these documents from Snowflake. Each job writes the same files to the
AEO Supabase project with `scripts/push-docs.mjs` (function `plg_docs_put`, key `PLG_DOCS_WRITE_KEY`), and the dbt_clay
`supabase_aeo` pipeline copies them to `DLT.SUPABASE_AEO.PLG_DOCS` every morning. The documents aren't readable with
the publishable key; the pipeline reads them with a separate read key.

One-time backfill (or after a missed day): `ArtifactData` `list` collection `youtube` with `out_dir` = `W/all` (follow
`next_cursor` until done), then `NODE_USE_ENV_PROXY=1 node scripts/push-docs.mjs backfill W/all/youtube`.
