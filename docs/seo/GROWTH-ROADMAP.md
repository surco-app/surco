# Growth roadmap

Date: 2026-12-11. Each action is scored for **impact**, **effort** and **confidence** (H, M or L). Confidence is how sure it is to help, given the evidence in SEO-AUDIT.md and COMPETITOR-ANALYSIS.md.

Rules that apply to every action:

- Nothing is deployed or published without Vicent's approval.
- No fake reviews, no vote rings, no automated comments, no bought links.
- Every claim on a page is a feature Surco has today.

## Immediate quick wins (done in branch `seo-geo`, not deployed)

| Action | Impact | Effort | Conf. |
|---|---|---|---|
| English home title and description with the searched jobs, within snippet limits | H | L | H |
| `x-default` to English | M | L | H |
| `Organization`, `WebSite`, richer `SoftwareApplication` JSON-LD | M | L | M |
| `/llms.txt` with a dead-link test | L | L | L (experimental) |
| Custom `noindex` 404 | L | L | H |
| README: Linux and 8 languages | M (GEO consistency) | L | H |

Pending approval (public, outside the repo):

| Action | Impact | Effort | Conf. |
|---|---|---|---|
| GitHub description and homepage fixes (commands in GEO-STRATEGY.md) | M | L | H |
| Product Hunt: add Linux | L | L | H |
| Submit the sitemap again in Search Console after deploy; inspect `/en` | M | L | H |
| Export the Search Console Performance report so the next decisions use real queries | H | L | H |

## First 7 days

| Action | Impact | Effort | Conf. |
|---|---|---|---|
| Sketch of a reusable `ProductPage` (hero, problem, real screenshots, features, visible FAQ + `FAQPage`, breadcrumbs + `BreadcrumbList`, internal links, CTA), built from the existing `ConvertPage`. Review with apple-design before building. | H | M | H |
| **Done (branch `seo-geo`)**: `/en/fake-flac-detector`, the quality hub, built on the reusable `ProductPage` (content in `src/lib/productPages.ts`, linked from the English footer) | H | M | H |
| **Done (branch `seo-geo`)**: `/en/fakin-the-funk-alternative` | H | M | H |
| **Done (branch `seo-geo`)**: `/en/spek-alternative` | M | M | H |
| **Done (branch `seo-geo`)**: `/en/discogs-tagger` | M | M | M |
| **Done (branch `seo-geo`)**: `/en/compare`: fair table against Fakin' The Funk, Spek, Spectro, Lexicon, OneTagger and Mp3tag, with what each does better and the date checked | H | M | M |
| **Done (branch `seo-geo`)**: `/en/facts`: twin of llms.txt with `SoftwareApplication` JSON-LD | M (GEO) | L | M |
| Content group on `page_view`, `github_click`, new download locations (ANALYTICS-PLAN.md) | M | L | H |
| Add Surco on AlternativeTo's Spek, OneTagger, Lexicon and Mp3tag pages (honest, one suggestion each) | M | L | M |

## First 30 days

| Action | Impact | Effort | Conf. |
|---|---|---|---|
| winget manifest for the Windows installer (check silent install first) | M | M | M |
| Forum post on the DJ TechTools forum: how to audit a library for fake files and replace them without losing cues. A real how-to, disclosed as written by Surco's developer. | H | M | M |
| Engine DJ community thread (Surco exports to Engine; OneTagger has one there) | M | L | M |
| Pitch Digital DJ Tips (https://www.digitaldjtips.com/contact-us/) and DJ TechTools (https://djtechtools.com/about/writers/) with the "fix it, don't just flag it" angle | H | M | L |
| Spanish versions of the P1 pages, if Search Console shows English traction | M | M | M |
| `/en/onetagger-alternative`, `/en/dj-library-manager` | M | M | M |
| Reddit: read the current rules of r/DJs, r/rekordbox and r/audiophile by hand before any post (research could not reach Reddit). Use weekly self-promotion threads where they exist. | M | L | L |
| Check the Serato backup gap a third party flagged (https://github.com/mookiejones/crateCraft/issues/369) before any page claims full backups | M | L | H |

## First 90 days

| Action | Impact | Effort | Conf. |
|---|---|---|---|
| Show HN, once, with a technical angle (parsing rekordbox, Engine and Serato libraries in an open-source app). Rules: https://news.ycombinator.com/showhn.html | M | L | L |
| YouTube outreach: Crossfader, DJHiKevin, Shamshir Sound (fake files), Alta In-Fidelidad (Spanish, fake FLACs). Offer nothing but the app and a short demo. | H | M | L |
| Own 2-minute demo video per P1 page (the `marketing-video` skill exists) | M | M | M |
| Directory listings: Softpedia, MacUpdate, linuxlinks, Flathub (AppImage audience) | L | L | M |
| Inclusion requests to listicles that already list free DJ tools (MusicTech, MagneticMag) | M | L | L |
| **Done (2026-12-11)**: the six product pages in all eight languages (Spanish at `/detector-flac-falsos`, `/alternativa-fakin-the-funk`, `/alternativa-spek`, `/etiquetador-discogs`, `/comparativa`, `/datos`; the rest under each prefix with the English slugs), copy in the locales under `productPages` | M | H | M |
| Homebrew cask core: only once the repo passes 75 stars (third-party submission) | L | L | H |
| Review: Search Console impressions per page, GA4 downloads by content group, monthly assistant check (GEO-STRATEGY.md). Cut pages with no impressions after 90 days; double down on what works. | H | L | H |

## Venues

| Venue | URL | Audience | Requirement | Relevance | Priority |
|---|---|---|---|---|---|
| AlternativeTo | https://alternativeto.net/software/surco/about/ | People looking for alternatives | Account; suggest as alternative | High | 7 days |
| DJ TechTools forum | https://forum.djtechtools.com/ | Gear and software DJs | Account; useful posts | High | 30 days |
| Engine DJ community | https://community.enginedj.com/ | Denon/Engine DJs | Account | High | 30 days |
| Digital DJ Tips | https://www.digitaldjtips.com/contact-us/ | Large DJ audience | Pitch by contact form | High | 30 days |
| DJ TechTools writers | https://djtechtools.com/about/writers/ | Technical DJs | Full outline | High | 30 days |
| winget | https://github.com/microsoft/winget-pkgs/blob/master/CONTRIBUTING.md | Windows users | Silent installer, manifest PR | Medium | 30 days |
| Show HN | https://news.ycombinator.com/showhn.html | Developers | Runnable, no signup, no vote asking | Medium | 90 days |
| Product Hunt | https://www.producthunt.com/products/surco | Makers | Already launched 2026-06-29 | Low | Fix listing only |
| Chocolatey | https://docs.chocolatey.org/en-us/community-repository/moderation/ | Windows power users | Moderated package | Low/Med | 90 days |
| Homebrew core | https://docs.brew.sh/Acceptable-Casks | macOS devs | 75 stars (third party) or 225 (self) | Low now | When eligible |
| Reddit (r/DJs, r/rekordbox, r/audiophile) | Rules unverified | DJs, audiophiles | Read sidebars first | High fit | 30 days, after reading rules |
