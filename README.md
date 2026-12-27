# DSH plugin index

Static catalogs of optional plugins for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). The catalog lists third-party packages; it does not install them or imply approval by DeepSeek.

## Catalogs

- **Generic plugins:** `https://chojiro.github.io/dsh-plugin-index/index.json` lists adapters that use supported upstream DSH APIs.
- **Fork plugins:** `https://chojiro.github.io/dsh-plugin-index/fork/index.json` lists plugins that require the [chojiro DSH fork baseline](https://github.com/chojiro/deepseek-harness/tree/main), including APIs not present in upstream DSH at the same version.

The catalogs use [DSH plugin index format 1](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.md#index-format), pinned to an exact Git commit and package directory.

## What happens on install

Adding a catalog source only lets DSH read this metadata. Installing a listed plugin requires choosing a version and confirming the exact source. Installation makes the package available to the current profile and normally enables it. Remove the bundle to delete its files; disabling only stops it loading. No plugin or service is installed by the catalog itself.

## Maintainers

Release entries must use a pinned Git source: `source.type: "git"` with the repository URL, full commit, and package path. DSH only offers Discover **Update** for bundles installed from a Git commit. Bundles installed from an archive or tarball must be uninstalled and installed again. Do not add archive entries. Earlier archive entries were converted to the Git commit of their release tag without changing their version or contents.

Do not move tags. Keep old versions for rollback and validate the JSON before publishing. A published catalog version keeps its original commit; changing code requires a new plugin version. `scripts/sync-catalog.mjs` refuses a catalog containing any non-Git source so the scheduled workflow cannot publish another un-updatable entry.

The catalog workflow in `.github/workflows/sync-catalogs.yml` checks both `@agent-interop/signet-memory` and `@agent-interop/workspace-history` hourly. It reads each plugin's `main` branch, runs its tests, and proposes a new immutable Git entry when the plugin's package version changes. Tests run with read-only repository access; a separate job publishes only the resulting catalog files. Maintainers can run it immediately from the Actions tab with **Run workflow**.

`.github/workflows/plugin-settings-smoke.yml` runs both current plugin checkouts in a real DSH A11y 1.0.2 Windows install with a disposable DSH home. It opens their plugin settings pages in Chrome and fails unless the Signet memory options and workspace-history setup page render. It runs daily and can be started with **Actions → Plugin settings smoke → Run workflow**. Screenshots are uploaded as the workflow artifact.

`.github/workflows/plugin-update-smoke.yml` verifies the delivery path after a catalog change. For **every plugin in both catalogs**, it installs the previous Git-pinned version in a new disposable DSH home, opens the real Discover page, requires the Update action for the latest Git-pinned version, applies it, and checks the installed manifest and saved Git dependency afterward. Adding a plugin to either catalog therefore requires it to have two published Git-pinned versions or the smoke fails. The script uses an isolated temporary `DSH_HOME` and refuses any path inside the user's real `~/.dsh`; it never updates an installed profile. Only Git-installed copies can exercise this path. Existing archive or tarball installs must be uninstalled and installed again from Discover and are never migrated by the test or workflow. Run it locally with `node scripts/smoke-plugin-updates.mjs` and the `DSH_SMOKE_EXE`, `DSH_SMOKE_BIN`, and `DSH_SMOKE_CHROME_PATH` environment variables; the CI workflow provisions those and uploads screenshots.

To refresh locally from a sibling checkout:

```powershell
node scripts/sync-catalog.mjs --repo ..\dsh-signet-memory --package packages/signet-memory --index index.json
node scripts/sync-catalog.mjs --repo ..\interop --package packages/workspace-history --index fork/index.json
```

## License

[MIT](LICENSE)
