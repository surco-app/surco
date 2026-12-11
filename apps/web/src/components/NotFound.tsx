import { HOME, PAGES } from '../lib/nav'

// Vercel serves dist/404.html for any path the site does not have. It is in English
// because that is where unmatched visitors go (x-default), with the Spanish home beside it.
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-svh max-w-lg flex-col justify-center px-6 py-16 text-fg">
      <a href={HOME.en} className="mb-6 inline-block w-fit">
        <img src="/logo.svg" alt="Surco" width={48} height={48} className="h-14 w-14" />
      </a>
      <h1 className="text-2xl font-semibold tracking-tight">This page doesn’t exist</h1>
      <p className="mt-4 text-sm leading-relaxed text-muted">
        The link may be old or mistyped. Everything Surco does is one click away.
      </p>
      <a
        href={PAGES.features.en}
        className="mt-6 inline-flex w-fit items-center rounded-full border border-line px-4 py-2 text-sm font-medium text-fg transition-colors hover:border-blue/50 hover:text-blue"
      >
        See all features →
      </a>
      <div className="mt-10 flex gap-6 text-sm text-faint">
        <a href={HOME.en} className="transition-colors hover:text-blue">
          ← Home
        </a>
        <a href={HOME.es} lang="es" className="transition-colors hover:text-blue">
          Inicio en español
        </a>
      </div>
    </main>
  )
}
