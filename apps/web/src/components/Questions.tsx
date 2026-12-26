import { H2, TEXT } from './Wide'

export default function Questions({
  title,
  items,
}: {
  title: string
  items: { q: string; a: string }[]
}) {
  return (
    <div className="grid gap-x-[clamp(32px,6vw,96px)] gap-y-6 lg:grid-cols-[1fr_1.7fr]">
      <h2 className={H2}>{title}</h2>
      <div className="border-t border-line">
        {items.map((item) => (
          <details key={item.q} className="group border-b border-line py-4">
            <summary className="-my-4 flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[17px] font-medium text-fg transition-colors hover:text-blue [&::-webkit-details-marker]:hidden">
              {item.q}
              <span
                className="font-mono text-lg leading-none text-blue transition-transform duration-200 group-open:rotate-45"
                aria-hidden="true"
              >
                +
              </span>
            </summary>
            <p className={`mt-3 max-w-[44em] ${TEXT}`}>{item.a}</p>
          </details>
        ))}
      </div>
    </div>
  )
}
