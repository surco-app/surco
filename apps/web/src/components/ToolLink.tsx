import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { type Tool, toolPaths } from '../lib/tools'

// From a text that talks about something to the page where the visitor can do it.
export default function ToolLink({
  to,
  className = 'inline-block justify-self-start py-2.5 text-[17px] font-medium text-blue',
}: {
  to: Tool
  className?: string
}) {
  const { t, i18n } = useTranslation()
  return (
    <a
      href={toolPaths(i18n.language as Language)[to]}
      data-testid={`tool-link-${to}`}
      className={className}
    >
      {t(`wayAround.links.${to}`)} →
    </a>
  )
}
