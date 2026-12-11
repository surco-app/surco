# SEO audit · getsurco.app

Date: 2026-12-11. Scope: the website in `apps/web`, the public GitHub repositories and Surco's footprint on the open web.

Labels used throughout the SEO docs:

- **Verified**: seen directly, with the URL or file given.
- **Unverified**: came from a search summary or a page that could not be loaded.
- **Assumption**: an inference, stated as such.

No traffic figures, rankings, search volumes or backlink counts appear in these documents because none were available. Search Console has been active since 2025-09-25, but its data was not part of this audit. An export of its Performance report (queries and pages, last 3 months) is the first thing to add.

## 1. What the site already does well (verified, from the repo)

| Area | State |
|---|---|
| Rendering | Static generation with `vite-react-ssg`. Every page ships its full text in the HTML, readable without JavaScript. The English home has about 2,260 words of server-rendered text. |
| Languages | 8 locales (es at the root, en, de, fr, pt-BR, ja, ca and it under prefixes) with `hreflang` on every page. |
| Canonicals | Every page declares its own absolute canonical URL. `www.getsurco.app` returns 308 to the apex domain. |
| Metadata | Unique title, description, Open Graph and Twitter tags per page and language. |
| Sitemap | `public/sitemap.xml`, 304 URLs. A test keeps it in step with the routes and forbids hand-typed `lastmod`, `changefreq` and `priority`, which Google ignores or distrusts when stale. |
| robots.txt | Allows everything and links the sitemap. |
| Long-tail pages | 4 converter landings (`/en/convert/flac-to-aiff`, `wav-to-aiff`, `flac-to-mp3`, `wav-to-mp3`) with visible FAQ and `FAQPage` JSON-LD, plus 26 use-case pages per language. |
| Images | All `<img>` tags on the audited pages carry `alt`. Hero images ship as 800 and 1200 px WebP. |
| Analytics | GA4 and Vercel Web Analytics, with a `file_download` event carrying OS, file, CTA location and version. See ANALYTICS-PLAN.md. |
| Noindex | The PayPal return pages are `noindex` and kept out of the sitemap, enforced by a test. |

## 2. Gaps found

### High impact

1. **The English home title named no problem anyone searches for.** "Surco: Get your DJ tracks ready in seconds" said nothing about tagging, converting or fake lossless files, and the 370-character description was cut off in results. **Fixed in this branch**: "Surco · Free DJ tagger, converter and fake FLAC checker", with a description that fits in 160 characters. A test holds both lengths.
2. **`x-default` pointed to the Spanish home.** A visitor in a language the site lacks (Dutch, Polish, Swedish...) was sent to Spanish, although DJs mostly search in English. **Fixed in this branch**: `x-default` points to the English counterpart of each page. No URL moved.
3. **No pages for the highest-intent searches.** Nothing on the site targets "fake FLAC detector", "Fakin' The Funk alternative", "Spek alternative", "Discogs tagger" or a comparison. The closest competitor (Spectro) owns these with dedicated pages (see COMPETITOR-ANALYSIS.md). Planned in GROWTH-ROADMAP.md, first 7 days.
4. **No visibility for non-branded queries** (verified absence in the result sets seen for "fake flac detector", "Fakin The Funk alternative", "free DJ library management software" and "Discogs tagger for DJs"). Branded searches surface Product Hunt and AlternativeTo before getsurco.app.

### Medium impact

5. **Structured data only on the home.** `SoftwareApplication` lived on the home alone, with no `Organization` or `WebSite`. **Fixed in this branch**: the home adds `Organization` (logo and `sameAs` to GitHub) and `WebSite`, and `SoftwareApplication` gains `license`, `downloadUrl` and `sameAs`. Still missing: `BreadcrumbList` on inner pages, which comes with the new page component.
6. **No custom 404.** Missing paths returned Vercel's 79-byte default page. **Fixed in this branch**: `/404` renders a `noindex` English page leading back to the homes and features. Vercel serves `dist/404.html` for unknown paths, and a client catch-all route (`*`) shows the same page after hydration. Without it, React Router replaced the page with its bare "Unexpected Application Error" (seen in a browser check, not by the tests).
7. **Inconsistent product facts across properties** (verified):
   - The README and the GitHub description said macOS and Windows, but every release ships a Linux AppImage and the site says Linux. **README fixed in this branch.**
   - The README said 6 app languages; the app has 8. **Fixed in this branch.**
   - The GitHub repository homepage field is `https://www.getsurco.app` (a redirect). Should be `https://getsurco.app/en`.
   - `surco-app/surco-releases` has a Spanish description and no homepage.
   - Product Hunt lists macOS and Windows only.
   - The README says "Everything runs on your machine", while metadata searches contact Discogs and other catalogs. `/llms.txt` states it precisely; the README line could follow.
8. **No machine-readable product summary.** **Added in this branch**: `/llms.txt` (experimental convention, see GEO-STRATEGY.md), with a test that fails if it links to a page the site does not serve.

### Low impact

9. **Home HTML weight.** The English home is 266 KB of HTML, about 77 KB of it inline SVG from the product scenes. It is cached at the edge and compressed, so this is not urgent. Measure LCP and INP in Search Console's Core Web Vitals report before acting.
10. **Large locale bundles** (290 to 400 KB JS chunks per language). They load after the HTML and do not block the first paint, but they weigh on INP on slow phones. Worth measuring, not acting blind.
11. **Spanish at the root.** Kept on purpose (decision of 2026-12-11). Moving English to the root with 301s would be the biggest change and the riskiest for what is already indexed.

## 3. Off-site footprint (verified unless marked)

| Venue | Status |
|---|---|
| Product Hunt | https://www.producthunt.com/products/surco, launched 2026-06-29, 2 upvotes on the page, 0 reviews. hunted.space shows 5 upvotes, 64th of the day. |
| AlternativeTo | https://alternativeto.net/software/surco/about/, 2 likes, 1 review. Listed as an alternative on Fakin' The Funk (https://alternativeto.net/software/fakin-the-funk-/) and linked with Spectro. Not visible on Spek, OneTagger, Lexicon, Mp3tag or Picard. |
| GitHub | https://github.com/surco-app/surco, 14 stars, 1 fork, 14 topics. Releases repo 1 star, Homebrew tap 0 stars. |
| Organic mentions | One: https://github.com/mookiejones/crateCraft/issues/369, a Serato tool citing Surco and noting it backs up every DJ library it writes except Serato's. |
| Hacker News | None (HN Algolia API). |
| winget, Chocolatey, homebrew-cask core, SourceForge, MacUpdate, Flathub | None. |
| YouTube, press, blogs, DJ forums | None seen. |
| Reddit | **Unverified**: reddit.com could not be reached from the research tools. Neither presence nor absence is claimed. |
| AI assistants | Not measured. Testing requires asking each assistant the target questions by hand; see GEO-STRATEGY.md for the protocol. |

Name collisions that pollute branded search (verified): a US techno DJ called SURCO, the Surco district in Lima, the "Alerta Surco" app, a Colombian agronomy app and a SoundCloud mix series. "Surco DJ app" or "getsurco" disambiguates.

## 4. Changes made in this branch

| Change | Files | Test |
|---|---|---|
| `x-default` to English | `src/lib/seo.ts`, `src/routes.tsx` | `src/lib/seo.test.ts` (mutation-checked) |
| `Organization` and `WebSite` JSON-LD, richer `SoftwareApplication` | `src/lib/seo.ts`, `src/routes.tsx` | `src/lib/seo.test.ts` |
| English home title and description | `src/i18n/locales/en.json` | `src/i18n/meta.test.ts` |
| Custom 404 | `src/components/NotFound.tsx`, `src/routes.tsx` | `src/components/notFound.test.ts`, `src/lib/sitemap.test.ts` |
| `/llms.txt` | `public/llms.txt` | `src/lib/llmsTxt.test.ts` (mutation-checked) |
| Linux and 8 languages in the READMEs | `README.md`, `README_ja.md` | none (docs) |

Not changed on purpose: no `lastmod` in the sitemap (an existing test forbids hand-maintained dates), no rating schema (no real reviews to back it), no new dependencies.
