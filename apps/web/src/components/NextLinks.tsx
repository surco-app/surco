import { useTranslation } from 'react-i18next'

// The last thing on a page, so reaching the end is never a dead end.
export default function NextLinks({ links }: { links: { href: string; label: string }[] }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('wayAround.next')} data-testid="next-links">
      <ul className="flex flex-wrap gap-x-7 gap-y-1 font-medium">
        {links.map((link) => (
          <li key={link.href}>
            <a
              href={link.href}
              className="inline-block py-2.5 text-muted transition-colors hover:text-blue"
            >
              {link.label} →
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
