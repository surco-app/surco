# Analytics and attribution plan

Date: 2026-12-11. Principle: learn which channels bring **people who install Surco**, not page views, without collecting personal data and without adding telemetry to the app. The app's promise of "no telemetry" (on the home and in `/en/privacy`) is a product feature and stays.

## 1. What exists today (verified in the repo)

| Tool | What it does |
|---|---|
| GA4 (`src/components/GoogleAnalytics.tsx`) | Loaded after hydration, production only. Manual `page_view` on every route change. |
| Vercel Web Analytics (`@vercel/analytics`) | Cookieless page views, referrers and countries. |
| `file_download` | Download clicks with `file_name`, `file_extension`, `surco_kind` (installer or releases page), `surco_location` (which of 9 CTAs), `surco_os`, `surco_version`. |
| `brew_copy` | Homebrew command copied, with location. |
| `section_view` | Home sections reached (12 locations). |
| `search` | Use-case page search terms and filters. |
| `donate_click` | Donate link clicks. |
| Stats page (`src/lib/stats.ts`, daily GitHub Action) | Real download counts from GitHub release assets, corrected for crawler fetches and Windows updates. |
| Search Console | Active since 2025-09-25 for the apex domain, sitemap submitted. |

Mapped to the events the brief asks for:

| Requested event | Status |
|---|---|
| download_clicked | **Exists** as `file_download` (GA4's standard name, which feeds its built-in reports) |
| platform_selected | **Exists** inside `file_download` as `surco_os` and the file name (arm64 vs x64) |
| download_completed | **Not measurable from the site**: the file comes from GitHub, so the browser never reports completion. GitHub asset counts (the stats page) are the completed-download measure, by platform and day. |
| feature_page_viewed / comparison_page_viewed | **Done**: every `page_view` carries `content_group` (below), no new event needed. |
| github_clicked | **Done**: `github_click` with `surco_location` (`footer`, `use-case-request`, `use-case-outro`). The footer now links the repository, which the site did not link before. |
| pricing_viewed / license_purchased | **Not applicable**: Surco is free. `donate_click` is the closest signal. |
| Application activation | **Not measured, on purpose**: no telemetry. See section 4. |

## 2. Changes to make (small, no new dependencies)

1. **Done.** **Content group per page type.** Send `content_group` with every `page_view`: `home`, `features`, `guide`, `use-case`, `convert`, `changelog`, `product` (fake FLAC detector, Discogs tagger), `alternative`, `compare`, `facts`, `marking-ways` (the marking ways DJs share), and `other` for privacy, stats and the rest (`contentGroup` in `src/lib/analytics.ts`). Then "downloads by landing page type" is one GA4 exploration. Implement next to the existing manual `page_view`, with a test on the path-to-group mapping.
2. **Done.** **`file_download` on the new pages** with new `DownloadLocation` values (`product-hero`, `product-closing`) so each landing page's CTA can be compared.
3. **Done.** **`github_click`** on links to the repository and to new issues, with location.
4. **UTM convention for links Surco places itself** (no UTMs on internal links):

   | Source | utm_source | utm_medium | utm_campaign |
   |---|---|---|---|
   | GitHub README | github | readme | profile |
   | GitHub releases page | github | releases | profile |
   | Product Hunt | producthunt | listing | launch |
   | AlternativeTo | alternativeto | listing | profile |
   | Forum post | forum-name | community | topic-slug |
   | Press article | outlet | press | article-slug |
   | Show HN | hackernews | community | show-hn |

5. **Key events in GA4**: mark `file_download` (with `surco_kind = installer`) and `brew_copy` as key events. This is a setting in the GA4 admin, not code.
6. **AI referrals**: a GA4 channel group "AI assistants" matching sessions from `chatgpt.com`, `perplexity.ai`, `gemini.google.com`, `copilot.microsoft.com` and `claude.ai`. Admin setting, no code.

## 3. The funnel

```
Search / referral / assistant
  → landing page          GA4 landing page + session source (+ content group)
  → download click        file_download (installer) or brew_copy
  → download completed    GitHub asset counts, per platform and day (stats page)
  → first launch          not measured (no telemetry)
```

Weekly read, by content group and channel: sessions → `file_download` installer rate. Monthly: Search Console impressions and clicks per new page, against the downloads the stats page shows.

## 4. Activation without telemetry

The app must not phone home. Proxies that respect that:

- **Update checks**: electron-updater fetches `latest-mac.yml`, `latest.yml` and `latest-linux.yml`, and Windows updates fetch `.exe.blockmap` from GitHub. The stats page already uses the blockmap to separate Windows installs from updates. That is an aggregate, anonymous signal of installs that stay in use.
- **Opt-in "how did you hear about Surco?"** in the first-run wizard, stored locally and never sent. **Not recommended**: it would need a network call to be useful, which breaks the promise.

Recommendation: rely on GitHub counts and update-file fetches. Do not add activation tracking.

## 5. Privacy

- No personal data in event parameters: no emails, no file names from the user's library, no free text other than the use-case search term (already sent; it is the visitor's search on the site, not personal data, but keep it out of any export shared outside GA4).
- The `/en/privacy` page says the site uses Google Analytics and Vercel Analytics "to count visits and downloads". `github_click` and `content_group` add no new kind of data (a click and the page type, both from the page itself), so the wording stays as it is in all eight languages.
