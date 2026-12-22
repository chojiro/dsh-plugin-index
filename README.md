# DSH plugin index

Static catalogs of optional plugins for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). The catalog lists third-party packages; it does not install them or imply approval by DeepSeek.

## Catalogs

- **Generic plugins:** `https://chojiro.github.io/dsh-plugin-index/index.json` lists adapters that use supported upstream DSH APIs.
- **Fork plugins:** `https://chojiro.github.io/dsh-plugin-index/fork/index.json` lists plugins that require the [chojiro DSH fork baseline](https://github.com/chojiro/deepseek-harness/tree/main), including APIs not present in upstream DSH at the same version.

The catalogs use [DSH plugin index format 1](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.md#index-format), pinned to an exact Git commit and package directory.

## What happens on install

Adding a catalog source only lets DSH read this metadata. Installing a listed plugin requires choosing a version and confirming the exact source. Installation makes the package available to the current profile and normally enables it. Remove the bundle to delete its files; disabling only stops it loading. No plugin or service is installed by the catalog itself.

## Maintainers

Release entries point only to reviewed commits. Do not move tags. Keep old versions for rollback and validate the JSON before publishing.

The Signet memory entry is refreshed hourly by `.github/workflows/sync-signet-memory.yml`. The workflow reads `@agent-interop/signet-memory` from the adapter's `main` branch, runs its tests, and pins the entry to that branch's commit. Maintainers can run it immediately from the Actions tab with **Run workflow**.

To refresh locally from a sibling checkout:

```powershell
node scripts/sync-signet-memory.mjs --repo ..\dsh-signet-memory
```

## License

[MIT](LICENSE)
