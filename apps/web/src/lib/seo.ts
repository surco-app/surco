import { LANGUAGES, type Language } from '../i18n'
import { SITE } from './sitemap'

// Every page names its counterpart in each language. Spanish keeps the root, but the
// default for languages the site does not have is English, the language DJs search in.
export function alternates(paths: Record<Language, string>) {
  return [
    ...LANGUAGES.map((lng) => ({ hrefLang: lng, href: `${SITE}${paths[lng]}` })),
    { hrefLang: 'x-default', href: `${SITE}${paths.en}` },
  ]
}
