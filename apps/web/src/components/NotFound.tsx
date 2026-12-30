import { useEffect, useState } from 'react'
import { Head } from 'vite-react-ssg'
import type { Language } from '../i18n'
import { LANGUAGES } from '../i18n'
import { HOME, PAGES } from '../lib/nav'
import { savedLanguage, visitorLanguage } from '../lib/useAutoLanguage'

type Copy = {
  title: string
  text: string
  features: string
  guide: string
  cases: string
  home: string
}

// Its own few words rather than the locale files: this one page would download all eight.
const COPY: Record<Language, Copy> = {
  es: {
    title: 'Esta página no existe',
    text: 'Puede que el enlace sea antiguo o esté mal escrito. Todo lo que hace Surco está a un clic.',
    features: 'Ver todas las funciones →',
    guide: 'Guía',
    cases: 'Casos de uso',
    home: 'Inicio en español',
  },
  en: {
    title: 'This page doesn’t exist',
    text: 'The link may be old or mistyped. Everything Surco does is one click away.',
    features: 'See all features →',
    guide: 'Guide',
    cases: 'Use cases',
    home: 'Home in English',
  },
  de: {
    title: 'Diese Seite gibt es nicht',
    text: 'Vielleicht ist der Link alt oder vertippt. Alles, was Surco kann, ist einen Klick entfernt.',
    features: 'Alle Funktionen ansehen →',
    guide: 'Anleitung',
    cases: 'Anwendungsfälle',
    home: 'Startseite auf Deutsch',
  },
  fr: {
    title: 'Cette page n’existe pas',
    text: 'Le lien est peut-être ancien ou mal écrit. Tout ce que fait Surco est à un clic.',
    features: 'Voir toutes les fonctions →',
    guide: 'Guide',
    cases: 'Cas d’usage',
    home: 'Accueil en français',
  },
  'pt-BR': {
    title: 'Esta página não existe',
    text: 'O link pode ser antigo ou ter um erro. Tudo o que o Surco faz está a um clique.',
    features: 'Ver todos os recursos →',
    guide: 'Guia',
    cases: 'Casos de uso',
    home: 'Início em português',
  },
  ja: {
    title: 'このページは存在しません',
    text: 'リンクが古いか、間違っている可能性があります。Surco のすべての機能はこちらからご覧いただけます。',
    features: 'すべての機能を見る →',
    guide: 'ガイド',
    cases: '使用例',
    home: '日本語のホーム',
  },
  ca: {
    title: 'Aquesta pàgina no existeix',
    text: "Pot ser que l'enllaç sigui antic o estigui mal escrit. Tot el que fa Surco és a un clic.",
    features: 'Veure totes les funcions →',
    guide: 'Guia',
    cases: "Casos d'ús",
    home: 'Inici en català',
  },
  it: {
    title: 'Questa pagina non esiste',
    text: 'Il link potrebbe essere vecchio o scritto male. Tutto quello che fa Surco è a un clic.',
    features: 'Vedi tutte le funzioni →',
    guide: 'Guida',
    cases: "Casi d'uso",
    home: 'Home in italiano',
  },
}

const languageOf = (pathname: string) =>
  LANGUAGES.find((lng) => lng !== 'es' && pathname.startsWith(`${HOME[lng]}/`)) ??
  visitorLanguage(savedLanguage(), navigator.language)

// Vercel serves dist/404.html for any path the site does not have. It is written in English,
// because that is where unmatched visitors go (x-default), and turns to the language of the
// address, or the visitor's, once it is open.
export default function NotFound() {
  const [lang, setLang] = useState<Language>('en')
  useEffect(() => {
    setLang(languageOf(location.pathname))
  }, [])
  const copy = COPY[lang]
  const other = lang === 'en' ? 'es' : 'en'
  const link = 'inline-block py-1.5 -my-1.5 transition-colors hover:text-fg'

  return (
    <>
      <Head>
        <html lang={lang} />
        <title>{`${copy.title} · Surco`}</title>
      </Head>
      <main
        lang={lang}
        className="mx-auto flex min-h-svh max-w-lg flex-col justify-center px-6 py-16 text-fg"
      >
        <a href={HOME[lang]} className="mb-6 inline-block w-fit">
          <img src="/logo.svg" alt="Surco" width={48} height={48} className="h-14 w-14" />
        </a>
        <h1 className="text-2xl font-semibold tracking-tight">{copy.title}</h1>
        <p className="mt-4 text-sm leading-relaxed text-muted">{copy.text}</p>
        <a href={PAGES.features[lang]} className={`mt-6 w-fit font-medium text-fg ${link}`}>
          {copy.features}
        </a>
        <div className="mt-10 flex flex-wrap gap-x-6 gap-y-3 text-sm text-faint">
          <a href={PAGES.guide[lang]} className={link}>
            {copy.guide}
          </a>
          <a href={PAGES.useCases[lang]} className={link}>
            {copy.cases}
          </a>
          <a href={HOME[other]} lang={other} className={link}>
            {COPY[other].home}
          </a>
        </div>
      </main>
    </>
  )
}
