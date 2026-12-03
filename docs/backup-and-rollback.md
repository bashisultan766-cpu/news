# Backup and Rollback

## Why this exists

The workspace is not a git repository, so there is no commit-level undo. A pre-change archive was created before implementation:

```
E:\Branding generator\backups\branding-tool-pre-change-2026-11-29.tgz
```

It excludes `node_modules/`, `.next/`, `tmp/`, `.harness/`, `.preview/` and `tsconfig.tsbuildinfo`, but includes source, config, scripts, docs and `data/` as they existed before this work.

## Verify the backup

```bash
tar -tzf "../backups/branding-tool-pre-change-2026-11-29.tgz" | head -20
tar -tzf "../backups/branding-tool-pre-change-2026-11-29.tgz" | grep "data/branding/chats.json"
```

Run from the app root (`E:\Branding generator\branding tool`).

## Before any risky change

1. Stop the dev/server process.
2. Create a timestamped archive:

```bash
mkdir -p ../backups
tar -czf "../backups/branding-tool-$(date +%Y%m%d-%H%M%S).tgz" \
  --exclude=node_modules --exclude=.next --exclude=tmp \
  --exclude=.harness --exclude=.preview --exclude=tsconfig.tsbuildinfo .
```

3. Confirm the archive contains `src/`, `package.json`, `package-lock.json` and `data/`.

## Rollback (full)

```bash
cd "E:/Branding generator"
# Move the current state aside rather than deleting it
mv "branding tool" "branding tool.rollback-$(date +%Y%m%d-%H%M%S)"
mkdir "branding tool"
tar -xzf "backups/branding-tool-pre-change-2026-11-29.tgz" -C "branding tool"
cd "branding tool"
npm install
npm run typecheck && npm test && npm run build
```

## Partial rollback (source only)

If only code changed and `data/` must be preserved:

```bash
cd "E:/Branding generator/branding tool"
mkdir -p ../tmp/source-restore
tar -xzf "../backups/branding-tool-pre-change-2026-11-29.tgz" \
  -C ../tmp/source-restore src package.json package-lock.json .env.example
cp -r ../tmp/source-restore/src ./src
cp ../tmp/source-restore/package.json ../tmp/source-restore/package-lock.json ./
npm install
```

Never delete `data/` during a source-only rollback; it contains chats, assets, projects, name history and learning state.

## Data-only recovery

If a store is corrupted, restore just that file from an archive into `data/branding/` or `data/name-checker/` while the server is stopped, then restart. Because writes are atomic, a partially written index is unlikely; a corrupt file is usually a sign of disk or process interruption.

## Rollback checklist

- [ ] Server stopped before restore.
- [ ] Current state preserved in a new archive.
- [ ] `data/` intentionally kept or restored.
- [ ] `npm install` run if `package.json` changed.
- [ ] `npm run typecheck`, `npm test`, `npm run build` green.
- [ ] Auth configuration reviewed (`BRANDING_AUTH_TOKEN` remains set in production).
