# UI preview

Renders every page of the app with invented data and photographs it. It never
touches the live database: the app is pointed at a small mock of Supabase on
this computer, the dev server refuses connections to any other host, and the
browser blocks every request that is not local.

All commands run from the root of this worktree.

## Set up once

1. `.env.local` in the worktree root must hold only these fake values. Never
   copy the real one here. (The file is git-ignored.)

   ```
   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54999
   NEXT_PUBLIC_SUPABASE_ANON_KEY=preview-anon-key
   SUPABASE_SERVICE_ROLE_KEY=preview-service-role-key
   NEXT_PUBLIC_APP_URL=http://127.0.0.1:3055
   ```

2. The browser driver, kept outside package.json (1.61.1 matches the installed
   `chromium-1228`; use 1.62.0 for `chromium-1234`):

   ```
   npm install --prefix .next/ui-preview --no-save --package-lock=false --ignore-scripts playwright-core@1.61.1
   ```

## Start (Git Bash, one terminal each)

```
node scripts/ui-preview/mock-supabase.mjs
```

```
NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS="--require=./scripts/ui-preview/block-network.cjs" node node_modules/next/dist/bin/next dev --webpack -H 127.0.0.1 -p 3055
```

PowerShell form of the second one:

```
$env:NEXT_TELEMETRY_DISABLED='1'; $env:NODE_OPTIONS='--require=./scripts/ui-preview/block-network.cjs'; node node_modules/next/dist/bin/next dev --webpack -H 127.0.0.1 -p 3055
```

`next dev` rewrites the heading level and line endings of `AGENTS.md` each time
it starts. Undo that change before committing.

The first visit to a page compiles it, which can take up to a minute. After
about 30 pages the dev server holds over 10 GB of memory and stalls; stop and
start it again, then shoot the routes that are left. The first shot after a
restart can come out blank (only a few words, "Invalid or unexpected token");
take it again.

## Shoot

```
node scripts/ui-preview/shoot.mjs --routes dashboard,den --persona leadership --viewport phone --theme light --full
```

| Option | Values | Default |
| --- | --- | --- |
| `--routes` | comma list such as `dashboard,command/watch,den?tab=menus`; `landing` is `/`; `all` | `all` |
| `--persona` | `leadership`, `captain`, `duty`, `den-head`, `tango-head`, `member` | `leadership` |
| `--viewport` | `phone` (390x844), `desktop` (1440x900), `small` (320x568) | `phone` |
| `--theme` | `light`, `dark` | `light` |
| `--mode` | `normal`, `empty` (no data), `error` (every read fails) | `normal` |
| `--full` | also saves `<route>-full.png`, the whole length of the page | off |
| `--click "Text"` | clicks something first, to photograph a tab or dialog; repeatable | |
| `--suffix` | added to the file name, for example `-menus` | |
| `--alarm` | leaves the Broken Arrow alarm open over the page | closed |
| `--keep` | keeps the mock's data as it is; without it each run starts from fresh data | off |
| `--out` | folder for the pictures | `.next/ui-preview/shots` |
| `--jobs` | pages at a time | `4` |
| `--wait` | shortest settling time in ms | `3500` |

`--persona`, `--viewport` and `--theme` also take comma lists. Pictures land in
`<out>/<persona>-<viewport>-<theme>[-<mode>]/<route>.png`. Leave the slash off
route names in Git Bash, which rewrites it.

The Broken Arrow alarm and all first-run prompts are closed or switched off first.

Each line starts with `ok` or `!!`, followed by what was found: crash text,
sideways overflow and the elements that cause it, text cut off at an edge, console errors, failed
requests. The end of the run lists anything the app asked for that the mock
does not have.

Do not run `empty` or `error` alongside a `normal` run: the app's own server
routes share one mode for the whole mock.

## Stop

Press Ctrl+C in each terminal, or find the two process ids and end those only:

```
netstat -ano | grep LISTENING | grep -E ':(3055|54999) '
taskkill //PID <pid> //F
```

## Data

- `fixtures.mjs` holds the data. Every name and number is invented; times are
  relative to when the mock started. `http://127.0.0.1:54999/__reset` rebuilds
  it, and restarting the mock picks up edits.
- `rpcs.mjs` answers database functions, `postgrest.mjs` answers table reads
  and writes, and `schema.mjs` reads columns and relations from
  `types/supabase.ts`, so a misspelt column fails here as it would for real.
- Writes are kept in memory only.
- Row-level security is only sketched (see `readable` in `mock-supabase.mjs`).
  Do not use the preview to judge who may see what.

## App crashes the data steps around

Both blank a whole page with "Something went wrong". Remove the workaround once
the app is fixed.

- `/training`: `components/training/TrainingOperations.tsx` and the page share a
  query key but fetch different columns. The mock adds the missing column; start
  it with `UI_PREVIEW_STRICT=1` to see the crash.
- `/compliance`: `components/compliance/ComplianceInitiatives.tsx` has no entry
  for the `programme_operation` project that the page's own Tasks tab creates.
  The fixtures give compliance no such project.
