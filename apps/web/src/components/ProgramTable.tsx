import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type Cell, PROGRAM_TABLE, PROGRAMS, type ProgramId } from '../lib/programTable'

function Mark({ cell }: { cell: Cell }) {
  const { t } = useTranslation()
  return (
    <>
      {cell.yes ? (
        <span data-testid="program-yes" className="font-medium text-fg">
          {t('features.programs.yes')}
        </span>
      ) : (
        <span data-testid="program-no" className="text-faint">
          {t('features.programs.no')}
        </span>
      )}
      {cell.note && (
        <span
          data-testid="program-note"
          className="mt-0.5 block text-sm leading-snug hyphens-auto text-muted [hyphenate-limit-chars:12]"
        >
          {t(`features.programs.notes.${cell.note}`)}
        </span>
      )}
    </>
  )
}

// Five programs side by side fit a tablet and up. On a phone the reader has one, two at most:
// they pick it and the table keeps that column alone, instead of sliding sideways.
export default function ProgramTable() {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<ProgramId>(PROGRAMS[0].id)
  return (
    <div data-testid="program-table">
      {/* biome-ignore lint/a11y/useSemanticElements: a <fieldset> is for a form's fields, and these are view toggles */}
      <div
        role="group"
        aria-label={t('features.programs.kicker')}
        className="mb-3 flex flex-wrap gap-x-5 gap-y-1 md:hidden"
      >
        {PROGRAMS.map((program) => (
          <button
            key={program.id}
            type="button"
            data-testid={`program-pick-${program.id}`}
            aria-pressed={program.id === picked}
            onClick={() => setPicked(program.id)}
            className="min-h-11 cursor-pointer border-b-2 border-transparent font-medium text-muted transition-colors active:text-fg aria-pressed:border-fg aria-pressed:text-fg"
          >
            {program.name}
          </button>
        ))}
      </div>
      <table
        aria-label={t('features.programs.region')}
        className="w-full table-fixed text-left text-[15.5px] leading-snug max-md:block"
      >
        <thead className="max-md:hidden">
          <tr>
            <th scope="col" className="w-[27%]">
              <span className="sr-only">{t('features.programs.feature')}</span>
            </th>
            {PROGRAMS.map((program) => (
              <th key={program.id} scope="col" className="pr-4 pb-3 text-base font-semibold">
                {program.name}
              </th>
            ))}
          </tr>
        </thead>
        {PROGRAM_TABLE.map((group) => (
          <tbody key={group.id} className="group/body max-md:block">
            <tr className="max-md:block">
              <th
                scope="colgroup"
                colSpan={PROGRAMS.length + 1}
                className="pt-9 pb-3 text-[1.2rem] font-semibold tracking-[-0.015em] group-first-of-type/body:pt-4 max-md:block"
              >
                {t(`features.programs.groups.${group.id}`)}
              </th>
            </tr>
            {group.rows.map((row) => (
              <tr
                key={row.id}
                className="border-t border-line align-top max-md:grid max-md:grid-cols-[minmax(0,1fr)_40%]"
              >
                <th scope="row" className="py-3.5 pr-5 font-normal">
                  {t(`features.programs.rows.${row.id}`)}
                </th>
                {PROGRAMS.map((program) => (
                  <td
                    key={program.id}
                    data-testid={`program-cell-${row.id}-${program.id}`}
                    data-picked={program.id === picked}
                    className="py-3.5 pr-4 max-md:data-[picked=false]:hidden"
                  >
                    <Mark cell={row.cells[program.id]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  )
}
