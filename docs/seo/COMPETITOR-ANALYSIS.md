# Competitor analysis

Date: 2026-12-11. Titles, descriptions and JSON-LD were read from each homepage; prices from each official page. Everything is **verified** unless marked. No traffic or ranking data is claimed.

## Summary table

| Tool | Price | Platforms | Core job | Alternative / vs pages | JSON-LD | Maintained |
|---|---|---|---|---|---|---|
| **Surco** | Free, GPL-3.0 | macOS, Windows, Linux | Tag, check quality, convert, cues, sync 6 DJ libraries | None yet | SoftwareApplication, Organization, WebSite (this branch) | Weekly releases |
| Spectro | $24.99 (1 Mac), $39 (2), first 100 tracks free | macOS 13+ | Fake lossless detector | Yes: /spek-alternative-mac, /audiochecker-alternative, /blog/fakin-the-funk-alternative-mac, /blog/spectro-vs-spek, more | SoftwareApplication, Offer, FAQPage, Organization, WebSite | Active |
| Fakin' The Funk? | Free up to 100 fakes, then €18.49 (its table says €15.99) | Windows, macOS, Linux via PlayOnLinux | Batch quality detection | On-page `#compare` table vs 9 tools | Organization, WebPage, WebSite | Active |
| Lexicon DJ | Free conversion; $10.49 or $20.99 per month; $249 or $499 lifetime | macOS, Windows, Linux (+ mobile) | DJ library management | Yes: /lexicon-vs-djcu, -rekordbuddy, -mixo, -djoid, -cratehackers | SoftwareApplication, AggregateRating 4.8 (172), Review, AggregateOffer | Active |
| OneTagger | Free, GPL-3.0 | Windows, macOS, Linux | Tagging for DJs | None | WebSite | Last release 2023-08 |
| Spek | Free, GPL-3.0 | Windows, macOS, Linux | Spectrogram viewer | None | None | Last release 2023-01 |
| Mp3tag | Windows free (unverified), Mac $24.99 | Windows, macOS | Generic tag editor | None | None | Active |
| MusicBrainz Picard | Free, GPL-2.0 | Windows, macOS, Linux | MusicBrainz tagger | None | SoftwareApplication, Organization | Active |
| Kid3 | Free | Windows, macOS, Linux | Generic tagger | None | WebSite | Active |
| Yate | $20 | macOS | Power-user tagger | None | None | Active |
| Mixed In Key | Paid (v8 reviewed at $58) | macOS, Windows | Key and energy detection | Owns dj.studio blog | Organization, WebSite, BreadcrumbList | Active |
| DJCU | €19.50 | macOS | Library conversion | None (domain down) | n/a | Unclear |
| Rekord Buddy | Free, open source since 2020 | macOS | Library conversion | n/a (domain dead) | n/a | Last push 2022 |
| DJ USB Tkit | Free, open source | Windows, macOS, Linux | USB sticks for DJ players | n/a | n/a | Unverified |
| CueRadar | n/a | n/a | **Does not exist**: cueradar.com is a domain for sale | n/a | n/a | n/a |

## Per competitor

### Spectro (closest direct rival, and the playbook to study)
- https://getspectro.app/ · Title "Spectro | Fake Lossless Detector for macOS" · H1 "Know which "lossless" tracks are really MP3s."
- Owns the fake-lossless intent with 66 URLs, most of them alternative, versus and explainer pages. Has a YouTube demo channel (@SpectroApp), Product Hunt, Indie Hackers and a DJ TechTools forum post ("I stop playing fake WAVs at gigs", https://forum.djtechtools.com/t/i-stop-playing-fake-wavs-at-gigs-heres-how-to-audit-your-entire-library-in-minutes/154703).
- **Where Surco is better (verified features):** free, Windows and Linux, open source, and it fixes what it finds: replace the fake with a better copy while keeping playlists and cues, convert, retag and sync to rekordbox, Traktor, Engine DJ, Serato and VirtualDJ.
- **Where Spectro is better:** a single-purpose, simpler pitch; Finder tags; fully offline by design.

### Fakin' The Funk?
- https://www.fakinthefunk.net/ · "Detect the true quality of your audio files in one batch."
- Earned press years ago: DJ TechTools review (2018), Digital DJ Tips (two articles), PCDJ blog. Its comparison table is a model for a fair `/compare`.
- **Surco's angle:** no 100-file cap, native Linux, and the quality check sits inside the workflow that fixes the file.

### Lexicon DJ
- https://www.lexicondj.com/ · "Library management for professional DJs".
- Large blog and one "vs" page per rival, each with a table, cost breakdown, switching guide and FAQ. Real rating schema backed by Trustpilot.
- **Surco's angle:** free and no account for tag finding, cue work and duplicates, which Lexicon paywalls; fake-lossless detection and audio conversion, which Lexicon does not advertise. Lexicon covers more DJ programs (djay Pro) and mobile.
- Comparing against Lexicon must stay narrow and honest: Lexicon's library conversion between DJ programs is broader than Surco's sync.

### OneTagger
- https://onetagger.github.io/ · "free open source cross-platform music tagger for DJs".
- What search returns for "Discogs tagger for DJs" (verified). No release since 2023.
- **Surco's angle:** same license, maintained weekly, plus quality checks, conversion and DJ library sync.

### Spek
- https://www.spek.cc/ (now a Substack). The default free spectrogram for a decade, 3.5k stars, no release since 2023.
- **Surco's angle:** batch verdicts with the measured numbers instead of reading one spectrogram at a time.

### Generic taggers (Mp3tag, Picard, Kid3, Yate)
- No DJ angle in any of them: no BPM, key or cues, no Beatport or Bandcamp sources, no sync. Surco should not try to outrank them for "tag editor"; it should own "tag editor for DJs".

## Opportunities

1. **Alternative pages Spectro does not serve:** "Spectro for Windows", "free Fakin' The Funk alternative", "Spek alternative with batch verdicts", "OneTagger alternative", "free Lexicon alternative for tagging and cues".
2. **The "fix it, don't just flag it" position.** Every quality checker stops at the verdict. Surco's replace flow (keep playlists and cues while swapping a fake for a real copy) has no equivalent among the competitors reviewed.
3. **Free, open source and cross-platform** is unique among the DJ-specific tools that are still maintained.
4. **Content that competitors earned press with** (library audits, fake files at gigs) is exactly what Surco does, with the added step of fixing.
5. **Product gap flagged by a third party:** Serato writes are not backed up the way the other libraries are (https://github.com/mookiejones/crateCraft/issues/369). Worth checking in the app before any comparison claims full backups.
