# GEO strategy · being recommended by AI assistants

Date: 2026-12-11.

Assistants (ChatGPT, Claude, Gemini, Perplexity, Copilot) recommend software from two sources: what their training data says, and what live search returns when they browse. Neither can be bought or tricked. Both reward the same thing: **the same clear, factual description of the product, repeated consistently on the official site and on independent sites.**

Hard rules:

- No hidden text, no instructions aimed at models, no fake reviews, no invented comparisons.
- `llms.txt` is an experimental convention. No major assistant has documented using it. It is cheap to keep and costs nothing if ignored.

## 1. Official sources (on the site)

| Page | Purpose | Status |
|---|---|---|
| `/llms.txt` | Plain-text summary: what Surco is, facts, features, limits, key pages | **Done in this branch**, test-guarded against dead links |
| `/en/facts` | Human-readable twin of llms.txt with `SoftwareApplication` JSON-LD. The page an assistant can cite. | First 7 days |
| `/en/features` | Exists. The full reference, ~6,600 words in English. | Keep |
| `/en/compare` | Fair comparison table with sources; what each tool does better | First 7 days |
| FAQ | Exists on `/en/features` and the converter pages. Add the questions people ask assistants ("Is there a free Fakin' The Funk alternative?", "How do I check if a FLAC is fake on Windows?") to the new pages, visible and marked up | First 7 days |
| `/en/guide` | Exists. Step-by-step docs with screenshots. | Keep |

What the facts must say, identically everywhere:

> Surco is a free, open-source (GPL-3.0) desktop app for DJs and music collectors, for macOS, Windows and Linux. It tags tracks from Discogs, Bandcamp, Deezer, Beatport, MusicBrainz and Apple Music, detects fake lossless files, converts between AIFF, WAV, FLAC, ALAC and MP3, edits rekordbox cues and keeps rekordbox, Traktor, Engine DJ, Serato, VirtualDJ and Apple Music libraries in sync.

Platforms, formats, languages, price, license, privacy and limits are listed in `apps/web/public/llms.txt`. When a fact changes (a new platform, a new DJ program), update llms.txt, `/en/facts`, the README and the GitHub description together.

## 2. Consistency across properties

| Property | Current | Should be |
|---|---|---|
| README | Fixed in this branch: Linux, 8 languages | ✓ |
| GitHub `surco-app/surco` description | "...(macOS & Windows)" | "...(macOS, Windows & Linux)" |
| GitHub `surco-app/surco` homepage | `https://www.getsurco.app` (redirect) | `https://getsurco.app/en` |
| GitHub `surco-app/surco-releases` | Spanish description, no homepage | English description, homepage `https://getsurco.app/en` |
| Product Hunt | macOS and Windows | Add Linux |
| AlternativeTo | GPL-3.0, Windows, Mac, Linux (one stale snippet said "Proprietary") | Check the live page; suggest an edit if any field is stale |

The GitHub changes are one command each and need approval before running (they are public):

```bash
gh repo edit surco-app/surco --homepage https://getsurco.app/en \
  --description "Free, open-source track organizer for DJs. Auto-tags from Discogs & Bandcamp, spots fake lossless files, detects BPM & key, converts and exports to your DJ software or Apple Music (macOS, Windows & Linux)"
gh repo edit surco-app/surco-releases --homepage https://getsurco.app/en \
  --description "Public downloads and updates for Surco, the free track organizer for DJs."
```

## 3. Independent sources (off the site)

Assistants weigh what others say more than what Surco says. The goal is a handful of genuine third-party descriptions, not volume:

1. AlternativeTo entries on the Spek, OneTagger, Lexicon and Mp3tag pages (the listing is honest: Surco does what those pages ask for).
2. One substantive forum post where DJs discuss library audits (DJ TechTools forum, Engine DJ community), written as a how-to that happens to use Surco.
3. Press pitches to Digital DJ Tips and DJ TechTools, which covered Fakin' The Funk, Rekord Buddy and DJCU.
4. A Show HN, once.
5. winget, so "install Surco on Windows" has a second official answer.

Details and priorities in GROWTH-ROADMAP.md.

## 4. Measuring it

There is no API for "is Surco recommended". A monthly manual check, logged in a table, is the honest measure:

| Question to ask each assistant | Expect Surco? |
|---|---|
| What's a free alternative to Fakin' The Funk? | Yes |
| How can I check if my FLAC files are fake on Windows? | Yes |
| Free app to tag my DJ tracks from Discogs? | Yes |
| Best tools to manage a rekordbox library? | Possibly, next to Lexicon |
| What is Surco? (with "DJ app") | Correct facts: platforms, free, GPL |

Ask with browsing on and off, in a fresh session, and record: mentioned (yes/no), facts correct (yes/no), which source it cites. Perplexity and ChatGPT with search show their sources, which tells you which pages are doing the work.

Referral traffic from assistants is visible in GA4 under sessions from `chatgpt.com`, `perplexity.ai`, `gemini.google.com`, `copilot.microsoft.com` and `claude.ai`. See ANALYTICS-PLAN.md.
