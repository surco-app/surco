# Keyword strategy

Date: 2026-12-11.

**No search volumes or keyword difficulty scores are given**, because no keyword tool or Search Console export was available. Priorities rest on three things that could be checked:

- **Fit**: does Surco really do this today? Checked against the site copy, the README and the desktop code.
- **Observed competition**: who appeared in the result sets seen during research (see SEO-AUDIT.md). "Thin" means maintained, dedicated pages were scarce in those results.
- **Download intent**: how close the searcher is to installing a desktop tool.

Once Search Console data is exported, add real impressions per cluster and re-rank.

## Validation of the initial keyword list

| Keyword | Surco does it? | Verdict |
|---|---|---|
| free fake FLAC detector | Yes: spectrogram, verdicts, batch, measured numbers | **Target** |
| Fakin The Funk alternative | Yes: batch quality detection, free, no file cap | **Target** |
| Spek alternative | Yes: spectrogram plus verdict, batch | **Target** |
| audio spectrum analyzer | Partly: a spectrogram for quality, not a general real-time analyzer | Target only as "spectrum analyzer for fake lossless", never as a generic analyzer |
| DJ music library management software | Yes, with limits: playlists of rekordbox, Traktor, Engine DJ, Apple Music; not a full cross-program converter like Lexicon | **Target, honest framing** |
| automatic Discogs music tagger | Yes: auto-match on import, Discogs among six sources | **Target** |
| batch audio converter for DJs | Yes | Covered by `/en/convert`; strengthen |
| FLAC to AIFF converter | Yes | Covered by `/en/convert/flac-to-aiff` |
| audio quality checker | Yes | **Target**, same cluster as fake FLAC |
| DJ music organizer | Yes | Home and features |
| lossless audio checker | Yes | Same cluster as fake FLAC |
| free audio metadata editor | Yes, but generic taggers dominate | Target as "metadata editor for DJs" |
| rekordbox library management tools | Yes: playlists, cues, matching, USB | **Target** |
| open source DJ software | Misleading: Surco is not DJ performance software (Mixxx is) | **Avoid** as a head term; use "open-source DJ library tool" |

## Clusters

Priority: P1 = build in the first 7 days, P2 = first 30, P3 = first 90.

### 1. Fake lossless and audio quality · P1
Intent: "is this file really lossless?" Highest download intent; Spectro is the only maintained competitor with pages for it, and it is macOS-only and paid.

- fake flac detector · fake flac checker · how to tell if a flac is fake
- lossless audio checker · audio quality checker · check if wav is real lossless
- fake lossless detector windows · fake hi-res detector · upsampled flac
- transcoded mp3 detection · 320 kbps disguised as flac
- spectrogram flac check · spectrum analyzer fake flac

Pages: `/en/fake-flac-detector` (new, the hub), existing `/en/use-cases/check-audio-quality` and `/en/use-cases/spot-fake-hi-res` (link from the hub).

### 2. Alternatives · P1
Intent: already knows a competitor, wants free, Windows, Linux, or maintained. Very high conversion.

- fakin the funk alternative · free fakin the funk alternative · fakin the funk mac / linux
- spek alternative · spek alternative mac · spek for batch
- spectro alternative windows
- onetagger alternative · lexicon dj free alternative (narrow: tagging and cues)

Pages: `/en/fakin-the-funk-alternative`, `/en/spek-alternative` (P1); `/en/onetagger-alternative` (P2). One page per competitor, no templated duplicates: each page must say what that competitor does better.

### 3. Tagging from catalogs · P1/P2
- discogs tagger · automatic discogs tagger · tag mp3 from discogs
- beatport tagger · bpm and key from beatport · bandcamp tags
- music tagger for djs · metadata editor for djs

Pages: `/en/discogs-tagger` (P1). Existing `/en/use-cases/bpm-and-key-from-beatport` and `/en/use-cases/auto-tag-downloads` link in.

### 4. Conversion for DJs · already covered, P2 to strengthen
- flac to aiff · wav to aiff · flac to mp3 · wav to mp3 (pages exist)
- convert flac to aiff keep tags · convert for rekordbox · aiff for cdj
- alac to aiff, m4a to aiff (P3: only if impressions show demand)

### 5. DJ library tools · P2
- rekordbox library management · rekordbox playlist tool · rekordbox cue points batch
- prepare usb for cdj · rekordbox usb export without rekordbox (check exact capability first)
- traktor collection tools · engine dj library tools
- remove duplicates rekordbox / apple music

Pages: `/en/dj-library-manager` (P2), plus existing use cases.

### 6. Comparison and facts · P1 for GEO
- surco vs spectro · surco vs fakin the funk · best fake flac detector
- best free dj tools · free dj library software

Pages: `/en/compare` (P1), `/en/facts` (P1).

## Spanish and other languages

The new pages ship in English first (decision of 2026-12-11). Spanish is the obvious second language: the site's root is Spanish, and at least one Spanish YouTube channel (Alta In-Fidelidad) covers fake FLACs with Spek. Translate once the English copy is approved and Search Console shows English impressions.

## Rules for every page

- Primary keyword in the title (≤ 60 characters), H1 and first paragraph, written for a person.
- Description ≤ 160 characters, with what Surco does and that it is free.
- No keyword lists in copy, no near-duplicate pages per keyword variant.
- Each claim traceable to a feature in `/en/features`.
