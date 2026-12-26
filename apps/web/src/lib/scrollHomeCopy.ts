import type { Language } from '../i18n'

// One entry of the crate: the cover's file and what the app wrote in each field.
type CrateEntry = { cover: string; tags: readonly string[] }

export type ScrollHomeCopy = {
  lede: string
  appAlt: string
  send: string
  sent: string
  quality: {
    title: string
    lede: string
    realAlt: string
    fakeAlt: string
    wall: string
    fake: string
    real: string
  }
  tags: { title: string; lede: string; fields: readonly string[]; crate: readonly CrateEntry[] }
  cues: { title: string; lede: string; alt: string }
  programs: { title: string; lede: string; alt: string }
  player: { title: string; text: string; alt: string }
  review: { title: string; text: string; alt: string }
  speed: { title: string; facts: readonly { value: string; unit?: string; text: string }[] }
  copyCommand: string
  copied: string
  close: string
  doneAlt: string
}

// Every picture on this home is the app itself, recorded in one language. A language joins the
// map when its own captures exist; until then it keeps the previous home, whose recording does
// speak it.
export const SCROLL_HOME: Partial<Record<Language, ScrollHomeCopy>> = {
  es: {
    lede: 'Convierte, etiqueta y comprueba tus pistas, y déjalas en tu programa DJ.',
    appAlt: 'Surco busca una pista en Discogs, rellena sus etiquetas y la convierte a AIFF',
    send: 'Enviármelo al ordenador',
    sent: 'Enlace copiado',
    quality: {
      title: 'Ese lossless era un MP3.',
      lede: 'El archivo pesa lo mismo, pero en el espectro se ve el muro.',
      realAlt: 'Espectro de un FLAC auténtico, con energía hasta lo más alto',
      fakeAlt: 'Espectro de un MP3 convertido a FLAC, vacío por encima de 16,5 kHz',
      wall: '16,5 kHz',
      fake: 'Falso lossless',
      real: 'Buena calidad',
    },
    tags: {
      title: 'Las etiquetas, de Discogs, en un clic.',
      lede: 'También de Bandcamp, Beatport, Deezer, MusicBrainz y Apple Music.',
      fields: ['Título', 'Artista', 'Álbum', 'Año', 'Género', 'Sello'],
      crate: [
        {
          cover: 'sash',
          tags: [
            'Encore Une Fois (Original 12")',
            'Sash!',
            'Encore Une Fois',
            '1996',
            'Euro House',
            'No Colors',
          ],
        },
        {
          cover: 'tukan',
          tags: [
            'Light A Rainbow (CJ Stone Remix)',
            'Tukan',
            'Light A Rainbow',
            '2001',
            'Electronic',
            'In Trance We Trust',
          ],
        },
        {
          cover: 'milk',
          tags: [
            'The Sun Always Shines On TV (Original Extended)',
            'Milk Inc.',
            'The Sun Always Shines On TV',
            '2003',
            'Electronic',
            'Antler-Subway',
          ],
        },
        {
          cover: 'ivd',
          tags: [
            'Try (Michael Woods Remix)',
            'Ian Van Dahl',
            'Try',
            '2002',
            'Electronic',
            'NuLife',
          ],
        },
        {
          cover: 'bullet',
          tags: [
            'Say Yeah',
            'Bulletproof',
            'Say Yeah / Dance To The Rhythm',
            '2001',
            'Electronic',
            'Tidy',
          ],
        },
        {
          cover: 'sylver',
          tags: [
            "Livin' My Life (Original Extended)",
            'Sylver',
            "Livin' My Life",
            '2003',
            'Trance',
            'Urban',
          ],
        },
        {
          cover: 'katty',
          tags: [
            'Take On Me (Speedomix)',
            'Katty B.',
            'Take On Me',
            '2008',
            'Italodance',
            '21st Century Records',
          ],
        },
        {
          cover: 'lasgo',
          tags: ['Surrender (Extended Mix)', 'Lasgo', 'Surrender', '2004', 'Trance', 'Positiva'],
        },
      ],
    },
    cues: {
      title: 'Marca el drop. El resto de cues se pone solo.',
      lede: 'Tu flujo los coloca igual en cada pista.',
      alt: 'El editor de cues de Surco. Al marcar el drop, el flujo coloca los cues de Pray, de Tina Cousins',
    },
    programs: {
      title: 'Lo cambias una vez. Lo ven todos tus programas.',
      lede: 'Y llevas tus playlists de uno a otro. Apple Music también recibe los cambios.',
      alt: 'La ventana Llevar a, con una playlist de rekordbox lista para cada programa',
    },
    player: {
      title: 'Prueba la mezcla antes de pincharla.',
      text: 'Dos decks con tus cues y tu rejilla, y la lista ordenada por lo que mejor encaja.',
      alt: 'El Reproductor de Surco con dos decks y la lista ordenada por encaje',
    },
    review: {
      title: 'Encuentra las erratas y los duplicados.',
      text: 'Eliges cómo debe quedar y el cambio llega a los archivos y a tus programas.',
      alt: 'La revisión de Surco con las propuestas de una playlist',
    },
    speed: {
      title: 'Rápido, muy rápido.',
      facts: [
        { value: '44', unit: 'ms', text: 'en responder la pestaña de rekordbox con 14.835 pistas' },
        { value: '25.000', text: 'pistas de Traktor seleccionadas de golpe' },
        { value: '5,3', unit: 's', text: 'en borrar los cues de 13.280 pistas en Engine DJ' },
      ],
    },
    copyCommand: 'Copiar el comando',
    copied: 'Copiado',
    close: 'Sin nube, sin límites y sin telemetría. Tus originales, a salvo.',
    doneAlt: 'Surco con la pista etiquetada y convertida a AIFF',
  },
}
