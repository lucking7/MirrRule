# MirrRule Architecture

MirrRule is a rule aggregation pipeline. It downloads upstream rule artifacts, normalizes each line into a shared in-memory rule model, then writes platform-specific outputs for Surge, Clash, Loon, and sing-box.

## Build pipeline

```text
Build/index.ts
  ├─ downloadGEOIP()
  ├─ RuleSourceProcessor
  │   ├─ fetchAssets() / loadRules()
  │   └─ shared ruleset publication
  │       └─ EnhancedFileOutput
  │           └─ createStrategiesForTargets()
  │               ├─ SurgeRuleSet
  │               ├─ ClashClassicRuleSet
  │               ├─ LoonRuleSet
  │               └─ SingboxSource
  └─ buildPublic()
      ├─ scanPublicTree() / treeDir()
      ├─ directory sorting
      └─ native directory HTML + inline CSS
```

`EnhancedFileOutput` owns normalization, canonical rule state, finalization, and logical rule summaries. Its state is private; platform writers remain four adapters behind the existing writer seam. `RuleSourceProcessor` retains the same publication interface. Each output instance is finalized once, by either `compile()` or `write()`.

Canonical rule collections deduplicate through Trie/Set storage, then platform writers apply their fixed output order. Logical output validation rejects a complete expression when a child cannot be represented by its platform. Base/Loon and Surge share recursive validation; Clash keeps its platform conversion and shares the quote-aware field splitter. sing-box rejects unsupported logical output. Rule source configuration does not switch either behavior per source.

Service subscriptions use `specialRules` with MetaCubeX text geosite categories; Netflix also merges MetaCubeX geoip CIDRs, Google also merges Google's published `goog.json` minus `cloud.json` (`Build/lib/primary-ip-sources.ts`) instead of MetaCubeX `geoip/google`, and BiliBili merges the `bilibili` and `biliintl` categories. WeChat remains a single blackmatrix7 source because MetaCubeX has no WeChat category. `smartConvertRule` normalizes numeric-leading domains and bare IPv4/IPv6 CIDRs before they enter the same canonical collections. `sourceFiles` are complementary inputs, not fallback URLs. When a source cannot be downloaded, the whole ruleset is republished from the accepted baseline's source snapshot with a build warning, so one unreachable upstream does not stop the others; without a usable snapshot the build fails.

## Upstream artifacts

Mirror sources use release adapters behind one artifact synchronization module, or a repository may list `branchFiles` instead: fixed paths read from a branch over `raw.githubusercontent.com` without a token (`GetSomeFries`), all required. Release assets and branch files are filtered before download, validated before publication, and replaced through the shared atomic-file primitive, so a failed download or post-process keeps the last-known-good file. Add another adapter only when a production source requires one.

`SyncResult.failed` is the sole failure list for release mirrors. The CLI and summaries derive their counts and messages from it, so the reported failures match the required-failure decision. The fmz200 CLI uses the shared `task()` entry point once per invocation.

The iRingo mirror syncs only `NSRingo/WeatherKit`, `NSRingo/News`, and `NSRingo/TV`. `iRingo.Maps`, `iRingo.Siri`, `iRingo.Search`, `iRingo.Spotlight`, and `iRingo.TestFlight` were retired on 2026-11-16 because Apple pins their certificates, and their paths are registered as retired in `Build/lib/artifact-lifecycle.ts`.

`tarball-utils` owns source selection and streaming transport for the previous-build and Sukka mock/module CLIs; extraction, filtering, category labels, and lifecycle remain with each CLI. Source inventory and health reports share URL redaction without changing source identity.

Source health probes carry the same request profile as their build source. Rule inputs (including `cloud.json`, listed alongside `goog.json` in the source inventory) use the Surge User-Agent, while GitHub release metadata and raw branch files use the mirror User-Agent.

## Plugin artifacts

The runner downloads and validates fresh plugin bodies through the browser gateway, then serves only those bodies on loopback. A pinned Script-Hub container uses host networking to convert the staged inputs, keeping canonical upstream identity in the results. Version-checked patches preserve regex character classes and URL capture replacements, and validate text-file mock responses before embedding them. Body/header replacement and static mock generation use the pinned upstream parser directly; integration tests execute the relevant functions from its exact source fixture and cover the patch CLI instead of copied helper implementations. The full container HTTP conversion path is verified in CI. jq_file and Kelee mock_file dependencies use the gateway. All script dependencies, including existing URLs on our own host, must be present in this run. Optional historical artifacts are restored only after fresh required inputs pass merging, without overwriting current outputs or changing conversion results. Retired Tencent Video artifacts are excluded from restoration and removed before public indexing, including build-only runs. Source script dependencies must survive conversion; unsupported Loon v2 actions fail instead of passing through the legacy fallback as empty modules.

Plugin conversions remain pending until every required script has a mirrored or cached URL. Canonical source identity follows each plugin through remote conversion, local fallback, cache, and publication. Publication reports `ready`, `degraded`, or `failed`, uses the shared atomic-file primitive, and prevents same-name plugins from sharing cached bytes.

Script extraction retains the source URL. The publication URL is chosen from the completed mirror map after downloading or cache fallback, rather than stored before those outcomes are known.

The standalone CLI requires every result to be `ready`. CI verifies selected plugin outputs against the current ready results, then dry-runs the entire merge. Inputs named `file://./builtins/<name>.sgmodule` are checked-in filters relative to the merge config. They must load and merge but have no conversion result or baseline copy. The dependency audit checks external scripts referenced by the merged output. Optional failures remain failed in the conversion report; missing required inputs cannot be replaced by previous NRRule artifacts in a run that requested conversion.

## CI task plan

The workflow's `prepare` job emits one `tasks` plan. Downstream jobs run from membership in that plan; the Build job owns mirror sync. A manual `mirror-sync` run therefore includes Build without deployment, while manual `deploy` builds and validates a fresh artifact before publishing it on `main`.

## Publication

Production uses one chain: candidate artifact, complete staged tree, NRRule Git commit, the exact commit's trusted Cloudflare Pages check, immutable and canonical HTTP acceptance, and a success receipt. Optional directories are copied by digest from the latest accepted receipt rather than the remote HEAD. The production lock serializes publication without cancelling a pushed commit's acceptance.

If the accepted baseline changes after a build, staging recomputes source deltas from existing candidate snapshots and refreshes preserved assets against that baseline. Retirement is owned by `artifact-lifecycle.ts` across restoration, indexing and staging. Historical rollback audits and snapshots are projected after current retirement cleanup, while retained outputs still require matching file digests. The index and manifest are regenerated from the final tree.

## Public index

`Build/build-public.ts` scans visible files under `public/` and renders their actual paths as a native `details` / `summary` directory tree. Root ordering comes from `Build/lib/public-index-sort.ts`; nested directories also prioritize `non_ip` and `ip`. Rendering sorts copied arrays, escapes labels, and URL-encodes path segments without mutating the input tree.

The index uses inline CSS from `Build/assets/ruleset-index.css`, system fonts, and the system light/dark preference. Root directories start expanded except `Mock` and `Internal`; nested directories start collapsed. File links point to NRRule's own artifacts, including the separate Surge, Clash, Loon, and sing-box directories. The page needs no frontend application JavaScript. Product and visual requirements are documented in [PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md), with upstream styling attribution in [Build/assets/README.md](Build/assets/README.md).

## Current scope

The current codebase no longer parses raw adblock filter syntax into rules. It consumes upstream rule files and forwards normalized rule-set output by target platform.

Historical adblock parsing code and unused output variants have been removed to keep the build path small and easier to audit.

## Attribution

The project derives part of its build and rule-output code from [SukkaW/Surge](https://github.com/SukkaW/Surge). SukkaW/Surge is licensed under AGPL-3.0; MirrRule is also distributed under AGPL-3.0.
