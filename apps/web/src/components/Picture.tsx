export const DIR = '/portada'

export const spectrum = (name: string) =>
  [1280, 2880, 5120].map((w) => `${DIR}/spectrum/${name}-${w}.avif ${w}w`).join(', ')
export const twoSizes = (name: string) =>
  `${DIR}/${name}-1170.avif 1170w, ${DIR}/${name}.avif 2160w`

const Picture = ({
  name,
  alt,
  width,
  height,
  phone,
  srcSet,
  eager,
  part,
  className,
}: {
  name: string
  alt: string
  width: number
  height: number
  phone?: { name: string; width: number; height: number }
  srcSet?: string
  eager?: boolean
  part?: string
  className?: string
}) => (
  <picture className={className}>
    {phone &&
      (['avif', 'webp'] as const).map((type) => (
        <source
          key={type}
          media="(max-width: 820px)"
          type={`image/${type}`}
          srcSet={`${DIR}/${phone.name}.${type}`}
          width={phone.width}
          height={phone.height}
        />
      ))}
    <source type="image/avif" srcSet={srcSet ?? `${DIR}/${name}.avif`} sizes="100vw" />
    <img
      src={`${DIR}/${name}.webp`}
      alt={alt}
      width={width}
      height={height}
      data-part={part}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
    />
  </picture>
)

export default Picture
