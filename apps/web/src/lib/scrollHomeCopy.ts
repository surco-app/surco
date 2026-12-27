import type { Language } from '../i18n'

// One entry of the crate: the cover's file and what the app wrote in each field.
type CrateEntry = { cover: string; tags: readonly string[] }

export type ScrollHomeCopy = {
  // How much the headline shrinks to be as wide as the shortest one, which is what the app's
  // floating parts leave free.
  fit: number
  lede: string
  appAlt: string
  quality: {
    title: string
    lede: string
    realAlt: string
    fakeAlt: string
    wall: string
    fake: string
    made: string
    real: string
  }
  tags: { title: string; lede: string; fields: readonly string[] }
  cues: { title: string; lede: string; alt: string }
  programs: { title: string; lede: string; alt: string }
  player: { title: string; text: string; alt: string }
  review: { title: string; text: string; alt: string }
  vinyl: { title: string; text: string; alt: string }
  copyCommand: string
  copied: string
  close: string
  doneAlt: string
}

// Titles, artists and labels are what the app wrote, so they are the same in every language.
export const CRATE: readonly CrateEntry[] = [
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
    tags: ['Try (Michael Woods Remix)', 'Ian Van Dahl', 'Try', '2002', 'Electronic', 'NuLife'],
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
]

// Every picture on this home is the app itself, recorded in one language. A language joins the
// map when its own captures exist; until then it keeps the previous home, whose recording does
// speak it.
export const SCROLL_HOME: Record<Language, ScrollHomeCopy> = {
  es: {
    fit: 1,
    lede: 'Convierte, etiqueta y comprueba tus pistas, y déjalas en rekordbox, Engine DJ, Traktor, Serato o VirtualDJ.',
    appAlt: 'Surco busca una pista en Discogs, rellena sus etiquetas y la convierte a AIFF',
    quality: {
      title: 'Ese lossless era un MP3.',
      lede: 'El archivo pesa lo mismo, pero en el espectro se ve el muro.',
      realAlt: 'Espectro de un FLAC auténtico, con energía hasta lo más alto',
      fakeAlt: 'Espectro de un MP3 convertido a FLAC, vacío por encima de 17 kHz',
      wall: '17 kHz',
      fake: 'Falso lossless',
      made: 'MP3 de 128 kbps pasado a FLAC',
      real: 'Buena calidad',
    },
    tags: {
      title: 'Las etiquetas, de Discogs, sin teclear nada.',
      lede: 'También de Bandcamp, Beatport, Deezer, MusicBrainz y Apple Music.',
      fields: ['Título', 'Artista', 'Álbum', 'Año', 'Género', 'Sello'],
    },
    cues: {
      title: 'Marca el drop. El resto de cues se pone solo.',
      lede: 'Tu flujo los coloca igual en cada pista.',
      alt: 'El editor de cues de Surco. Al marcar el drop, el flujo coloca los cues de Pray, de Tina Cousins',
    },
    programs: {
      title: 'Lo cambias una vez. Lo ven todos tus programas.',
      lede: 'Y llevas tus playlists de rekordbox a los demás, o de uno a otro. Apple Music también recibe los cambios.',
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
    vinyl: {
      title: 'Una cara de vinilo, canción a canción.',
      text: 'Busca el disco y sus duraciones ayudan a colocar los cortes. Los ajustas en la onda y cada canción sale con sus etiquetas.',
      alt: 'La ventana Separar en pistas, con la cara A de un vinilo cortada en sus dos canciones',
    },
    copyCommand: 'Copiar el comando',
    copied: 'Copiado',
    close: 'Sin nube, sin límites y sin telemetría. Tus originales, a salvo.',
    doneAlt: 'Surco con la pista etiquetada y convertida a AIFF',
  },
  en: {
    fit: 0.86,
    lede: 'Convert, tag and check your tracks, then drop them into rekordbox, Engine DJ, Traktor, Serato or VirtualDJ.',
    appAlt: 'Surco finds a track on Discogs, fills in its tags and converts it to AIFF',
    quality: {
      title: 'That lossless file was an MP3.',
      lede: 'The file weighs the same, but the spectrum shows the wall.',
      realAlt: 'Spectrum of a genuine FLAC, with energy all the way up',
      fakeAlt: 'Spectrum of an MP3 converted to FLAC, empty above 17 kHz',
      wall: '17 kHz',
      fake: 'Fake lossless',
      made: 'A 128 kbps MP3 saved as FLAC',
      real: 'Good quality',
    },
    tags: {
      title: 'The tags, from Discogs, with no typing.',
      lede: 'From Bandcamp, Beatport, Deezer, MusicBrainz and Apple Music too.',
      fields: ['Title', 'Artist', 'Album', 'Year', 'Genre', 'Label'],
    },
    cues: {
      title: 'Mark the drop. The rest of the cues place themselves.',
      lede: 'Your flow places them the same way on every track.',
      alt: 'The Surco cue editor. Once the drop is marked, the flow places the cues of Pray, by Tina Cousins',
    },
    programs: {
      title: 'Change it once. Every program sees it.',
      lede: 'And take your playlists from rekordbox to the rest, or from one to another. Apple Music gets the changes too.',
      alt: 'The Take to window, with a rekordbox playlist ready for each program',
    },
    player: {
      title: 'Try the mix before you play it.',
      text: 'Two decks with your cues and your grid, and the list sorted by what fits best.',
      alt: 'The Surco Player with two decks and the list sorted by fit',
    },
    review: {
      title: 'Find the typos and the duplicates.',
      text: 'You choose how it should read, and the change reaches your files and your programs.',
      alt: 'The Surco review with the suggestions for a playlist',
    },
    vinyl: {
      title: 'A vinyl side, song by song.',
      text: 'Find the record and its track lengths help place the cuts. You adjust them on the wave, and each song comes out tagged.',
      alt: 'The Split into tracks window, with the A side of a record cut into its two songs',
    },
    copyCommand: 'Copy the command',
    copied: 'Copied!',
    close: 'No cloud, no limits and no telemetry. Your originals stay safe.',
    doneAlt: 'Surco with the track tagged and converted to AIFF',
  },
  de: {
    fit: 0.75,
    lede: 'Konvertiere, tagge und prüfe deine Tracks und leg sie in rekordbox, Engine DJ, Traktor, Serato oder VirtualDJ ab.',
    appAlt: 'Surco sucht einen Track auf Discogs, füllt seine Tags aus und konvertiert ihn in AIFF',
    quality: {
      title: 'Diese verlustfreie Datei war ein MP3.',
      lede: 'Die Datei ist genauso groß, aber das Spektrum zeigt die Wand.',
      realAlt: 'Spektrum einer echten FLAC-Datei mit Energie bis ganz nach oben',
      fakeAlt: 'Spektrum eines in FLAC umgewandelten MP3, leer oberhalb von 17 kHz',
      wall: '17 kHz',
      fake: 'Fake-Lossless',
      made: 'MP3 mit 128 kbit/s als FLAC',
      real: 'Gute Qualität',
    },
    tags: {
      title: 'Die Tags von Discogs, ganz ohne Tippen.',
      lede: 'Auch von Bandcamp, Beatport, Deezer, MusicBrainz und Apple Music.',
      fields: ['Titel', 'Künstler', 'Album', 'Jahr', 'Genre', 'Label'],
    },
    cues: {
      title: 'Markier den Drop. Die übrigen Cues setzen sich selbst.',
      lede: 'Dein Ablauf setzt sie in jedem Track gleich.',
      alt: 'Der Cue-Editor von Surco. Sobald der Drop markiert ist, setzt der Ablauf die Cues von Pray von Tina Cousins',
    },
    programs: {
      title: 'Einmal ändern. Alle Programme sehen es.',
      lede: 'Und deine Playlists nimmst du von rekordbox in die anderen mit, oder von einem ins andere. Auch Apple Music bekommt die Änderungen.',
      alt: 'Das Übertragungsfenster mit einer rekordbox-Playlist, bereit für jedes Programm',
    },
    player: {
      title: 'Probier den Mix aus, bevor du ihn auflegst.',
      text: 'Zwei Decks mit deinen Cues und deinem Raster, und die Liste sortiert nach dem, was am besten passt.',
      alt: 'Der Player von Surco mit zwei Decks und der nach Passung sortierten Liste',
    },
    review: {
      title: 'Finde die Tippfehler und die Duplikate.',
      text: 'Du wählst, wie es heißen soll, und die Änderung kommt in deinen Dateien und Programmen an.',
      alt: 'Die Prüfung von Surco mit den Vorschlägen für eine Playlist',
    },
    vinyl: {
      title: 'Eine Vinylseite, Song für Song.',
      text: 'Such die Platte, und ihre Tracklängen helfen beim Setzen der Schnitte. Du passt sie auf der Wellenform an, und jeder Song ist schon getaggt.',
      alt: 'Das Fenster In Tracks aufteilen mit der A-Seite einer Platte, geschnitten in ihre zwei Songs',
    },
    copyCommand: 'Befehl kopieren',
    copied: 'Kopiert!',
    close: 'Keine Cloud, keine Limits, keine Telemetrie. Deine Originale bleiben sicher.',
    doneAlt: 'Surco mit dem getaggten und in AIFF konvertierten Track',
  },
  fr: {
    fit: 1,
    lede: 'Convertis, tague et vérifie tes morceaux, puis dépose-les dans rekordbox, Engine DJ, Traktor, Serato ou VirtualDJ.',
    appAlt: 'Surco cherche un morceau sur Discogs, remplit ses tags et le convertit en AIFF',
    quality: {
      title: 'Ce fichier sans perte était un MP3.',
      lede: 'Le fichier pèse pareil, mais le spectre montre le mur.',
      realAlt: 'Spectre d’un vrai FLAC, avec de l’énergie jusqu’en haut',
      fakeAlt: 'Spectre d’un MP3 converti en FLAC, vide au-dessus de 17 kHz',
      wall: '17 kHz',
      fake: 'Faux sans perte',
      made: 'MP3 à 128 kbit/s enregistré en FLAC',
      real: 'Bonne qualité',
    },
    tags: {
      title: 'Les tags, depuis Discogs, sans rien taper.',
      lede: 'Mais aussi de Bandcamp, Beatport, Deezer, MusicBrainz et Apple Music.',
      fields: ['Titre', 'Artiste', 'Album', 'Année', 'Genre', 'Label'],
    },
    cues: {
      title: 'Marque le drop. Le reste des cues se place tout seul.',
      lede: 'Ton flux les place pareil sur chaque morceau.',
      alt: 'L’éditeur de cues de Surco. Une fois le drop marqué, le flux place les cues de Pray, de Tina Cousins',
    },
    programs: {
      title: 'Tu le changes une fois. Tous tes logiciels le voient.',
      lede: 'Et tu emmènes tes playlists de rekordbox vers les autres, ou de l’un à l’autre. Apple Music reçoit aussi les changements.',
      alt: 'La fenêtre de transfert, avec une playlist rekordbox prête pour chaque logiciel',
    },
    player: {
      title: 'Essaie le mix avant de le passer.',
      text: 'Deux decks avec tes cues et ta grille, et la liste triée selon ce qui s’accorde le mieux.',
      alt: 'Le Lecteur de Surco avec deux decks et la liste triée par affinité',
    },
    review: {
      title: 'Repère les fautes et les doublons.',
      text: 'Tu choisis la bonne version et le changement arrive dans tes fichiers et tes logiciels.',
      alt: 'La révision de Surco avec les propositions pour une playlist',
    },
    vinyl: {
      title: 'Une face de vinyle, morceau par morceau.',
      text: 'Cherche le disque et la durée de ses morceaux aide à placer les coupes. Tu les ajustes sur la forme d’onde et chaque morceau sort avec ses tags.',
      alt: 'La fenêtre Séparer en morceaux, avec la face A d’un vinyle coupée en ses deux morceaux',
    },
    copyCommand: 'Copier la commande',
    copied: 'Copié !',
    close: 'Sans cloud, sans limites et sans télémétrie. Tes originaux restent à l’abri.',
    doneAlt: 'Surco avec le morceau tagué et converti en AIFF',
  },
  it: {
    fit: 0.97,
    lede: 'Converti, tagga e controlla i tuoi brani, e mettili in rekordbox, Engine DJ, Traktor, Serato o VirtualDJ.',
    appAlt: 'Surco cerca un brano su Discogs, compila i suoi tag e lo converte in AIFF',
    quality: {
      title: 'Quel lossless era un MP3.',
      lede: 'Il file pesa uguale, ma nello spettro si vede il muro.',
      realAlt: 'Spettro di un FLAC autentico, con energia fino in alto',
      fakeAlt: 'Spettro di un MP3 convertito in FLAC, vuoto sopra i 17 kHz',
      wall: '17 kHz',
      fake: 'Falso lossless',
      made: 'MP3 a 128 kbps salvato in FLAC',
      real: 'Buona qualità',
    },
    tags: {
      title: 'I tag, da Discogs, senza digitare nulla.',
      lede: 'Anche da Bandcamp, Beatport, Deezer, MusicBrainz e Apple Music.',
      fields: ['Titolo', 'Artista', 'Album', 'Anno', 'Genere', 'Etichetta'],
    },
    cues: {
      title: 'Segna il drop. Gli altri cue si mettono da soli.',
      lede: 'Il tuo flusso li mette allo stesso modo in ogni brano.',
      alt: 'L’editor dei cue di Surco. Segnato il drop, il flusso mette i cue di Pray, di Tina Cousins',
    },
    programs: {
      title: 'Lo cambi una volta. Lo vedono tutti i tuoi programmi.',
      lede: 'E porti le tue playlist da rekordbox agli altri, o da uno all’altro. Anche Apple Music riceve le modifiche.',
      alt: 'La finestra di trasferimento, con una playlist di rekordbox pronta per ogni programma',
    },
    player: {
      title: 'Prova il mix prima di suonarlo.',
      text: 'Due deck con i tuoi cue e la tua griglia, e la lista ordinata in base a cosa si abbina meglio.',
      alt: 'Il Player di Surco con due deck e la lista ordinata per affinità',
    },
    review: {
      title: 'Trova i refusi e i duplicati.',
      text: 'Scegli come deve restare e la modifica arriva ai file e ai tuoi programmi.',
      alt: 'La revisione di Surco con le proposte per una playlist',
    },
    vinyl: {
      title: 'Un lato di vinile, canzone per canzone.',
      text: "Cerca il disco e le durate dei suoi brani aiutano a mettere i tagli. Li regoli sulla forma d'onda e ogni canzone esce con i suoi tag.",
      alt: 'La finestra Dividi in brani, con il lato A di un vinile tagliato nelle sue due canzoni',
    },
    copyCommand: 'Copia il comando',
    copied: 'Copiato!',
    close: 'Senza cloud, senza limiti e senza telemetria. I tuoi originali, al sicuro.',
    doneAlt: 'Surco con il brano taggato e convertito in AIFF',
  },
  'pt-BR': {
    fit: 0.76,
    lede: 'Converta, etiquete e confira suas faixas, e leve tudo para o rekordbox, Engine DJ, Traktor, Serato ou VirtualDJ.',
    appAlt: 'O Surco busca uma faixa no Discogs, preenche as tags e a converte para AIFF',
    quality: {
      title: 'Aquele lossless era um MP3.',
      lede: 'O arquivo pesa o mesmo, mas o espectro mostra a parede.',
      realAlt: 'Espectro de um FLAC autêntico, com energia até o topo',
      fakeAlt: 'Espectro de um MP3 convertido para FLAC, vazio acima de 17 kHz',
      wall: '17 kHz',
      fake: 'Falso lossless',
      made: 'MP3 de 128 kbps salvo como FLAC',
      real: 'Boa qualidade',
    },
    tags: {
      title: 'As tags do Discogs, sem digitar nada.',
      lede: 'Também do Bandcamp, Beatport, Deezer, MusicBrainz e Apple Music.',
      fields: ['Título', 'Artista', 'Álbum', 'Ano', 'Gênero', 'Selo'],
    },
    cues: {
      title: 'Marque o drop. O resto dos cues se posiciona sozinho.',
      lede: 'Seu fluxo os posiciona do mesmo jeito em cada faixa.',
      alt: 'O editor de cues do Surco. Com o drop marcado, o fluxo posiciona os cues de Pray, de Tina Cousins',
    },
    programs: {
      title: 'Você muda uma vez. Todos os seus programas veem.',
      lede: 'E você leva suas playlists do rekordbox para os outros, ou de um para outro. O Apple Music também recebe as mudanças.',
      alt: 'A janela de transferência, com uma playlist do rekordbox pronta para cada programa',
    },
    player: {
      title: 'Teste a mixagem antes de tocá-la.',
      text: 'Dois decks com seus cues e sua grade, e a lista ordenada pelo que encaixa melhor.',
      alt: 'O Player do Surco com dois decks e a lista ordenada por encaixe',
    },
    review: {
      title: 'Encontre os erros e os duplicados.',
      text: 'Você escolhe como deve ficar e a mudança chega aos arquivos e aos seus programas.',
      alt: 'A revisão do Surco com as sugestões para uma playlist',
    },
    vinyl: {
      title: 'Um lado de vinil, música por música.',
      text: 'Busque o disco e a duração das faixas ajuda a posicionar os cortes. Você ajusta na onda, e cada música sai com suas tags.',
      alt: 'A janela Separar em faixas, com o lado A de um vinil cortado em suas duas músicas',
    },
    copyCommand: 'Copiar o comando',
    copied: 'Copiado!',
    close: 'Sem nuvem, sem limites e sem telemetria. Seus originais, a salvo.',
    doneAlt: 'O Surco com a faixa etiquetada e convertida para AIFF',
  },
  ca: {
    fit: 0.91,
    lede: 'Converteix, etiqueta i comprova les teves pistes, i deixa-les a rekordbox, Engine DJ, Traktor, Serato o VirtualDJ.',
    appAlt: 'Surco busca una pista a Discogs, omple les seves etiquetes i la converteix a AIFF',
    quality: {
      title: 'Aquell lossless era un MP3.',
      lede: 'El fitxer pesa el mateix, però a l’espectre es veu el mur.',
      realAlt: 'Espectre d’un FLAC autèntic, amb energia fins a dalt de tot',
      fakeAlt: 'Espectre d’un MP3 convertit a FLAC, buit per sobre de 17 kHz',
      wall: '17 kHz',
      fake: 'Fals lossless',
      made: 'MP3 de 128 kbps passat a FLAC',
      real: 'Bona qualitat',
    },
    tags: {
      title: 'Les etiquetes, de Discogs, sense teclejar res.',
      lede: 'També de Bandcamp, Beatport, Deezer, MusicBrainz i Apple Music.',
      fields: ['Títol', 'Artista', 'Àlbum', 'Any', 'Gènere', 'Segell'],
    },
    cues: {
      title: 'Marca el drop. La resta de cues es posen sols.',
      lede: 'El teu flux els posa igual a cada pista.',
      alt: 'L’editor de cues de Surco. En marcar el drop, el flux posa els cues de Pray, de Tina Cousins',
    },
    programs: {
      title: 'Ho canvies un cop. Ho veuen tots els teus programes.',
      lede: 'I portes les teves playlists de rekordbox als altres, o d’un a l’altre. Apple Music també rep els canvis.',
      alt: 'La finestra de transferència, amb una playlist de rekordbox a punt per a cada programa',
    },
    player: {
      title: 'Prova la mescla abans de punxar-la.',
      text: 'Dos decks amb els teus cues i la teva graella, i la llista ordenada pel que encaixa millor.',
      alt: 'El Reproductor de Surco amb dos decks i la llista ordenada per encaix',
    },
    review: {
      title: 'Troba les errates i els duplicats.',
      text: 'Tries com ha de quedar i el canvi arriba als fitxers i als teus programes.',
      alt: 'La revisió de Surco amb les propostes d’una playlist',
    },
    vinyl: {
      title: 'Una cara de vinil, cançó a cançó.',
      text: "Cerca el disc i les seves durades ajuden a col·locar els talls. Els ajustes a l'ona i cada cançó surt amb les seves etiquetes.",
      alt: "La finestra Separar en pistes, amb la cara A d'un vinil tallada en les seves dues cançons",
    },
    copyCommand: 'Copia l’ordre',
    copied: 'Copiat!',
    close: 'Sense núvol, sense límits i sense telemetria. Els teus originals, fora de perill.',
    doneAlt: 'Surco amb la pista etiquetada i convertida a AIFF',
  },
  ja: {
    // \u200b marks where a headline may break: Safari has no phrase breaking and would cut words.
    fit: 0.76,
    lede: '変換も、タグ付けも、音質の確認も。仕上げたトラックをrekordbox、Engine DJ、Traktor、Serato、VirtualDJへ。',
    appAlt: 'SurcoがDiscogsでトラックを検索し、タグを入力してAIFFに変換する様子',
    quality: {
      title: 'そのロスレス音源は MP3 でした。',
      lede: 'ファイルサイズは同じでも、スペクトラムを見れば壁がはっきり。',
      realAlt: '高域までエネルギーがある本物のFLACのスペクトラム',
      fakeAlt: 'MP3から変換されたFLACのスペクトラム。17 kHzより上は空白',
      wall: '17 kHz',
      fake: '偽ロスレス',
      made: '128 kbpsのMP3をFLACにしたもの',
      real: '高音質',
    },
    tags: {
      title: 'Discogs の\u200bタグを\u200b手入力なしで\u200b取得。',
      lede: 'Bandcamp、Beatport、Deezer、MusicBrainz、Apple Musicからも取得できます。',
      fields: ['タイトル', 'アーティスト', 'アルバム', '年', 'ジャンル', 'レーベル'],
    },
    cues: {
      title: 'ドロップを\u200b指定するだけ。\u200b残りの\u200bキューは\u200b自動で\u200b配置。',
      lede: 'あなたのフローが、どのトラックにも同じように配置します。',
      alt: 'Surcoのキューエディター。ドロップを指定すると、フローがTina CousinsのPrayにキューを配置',
    },
    programs: {
      title: '一度\u200b変えれば、\u200bすべての\u200bアプリに\u200b届く。',
      lede: 'プレイリストもrekordboxからほかのアプリへ、アプリからアプリへ。変更はApple Musicにも届きます。',
      alt: 'rekordboxのプレイリストを各アプリに送る準備ができた転送ウィンドウ',
    },
    player: {
      title: 'ミックスは、\u200bかける前に\u200b試そう。',
      text: 'キューとグリッドが揃った2つのデッキ。リストは相性のいい順に並びます。',
      alt: '2つのデッキと相性順のリストを表示するSurcoのプレイヤー',
    },
    review: {
      title: '誤字と\u200b重複を\u200b見つける。',
      text: '正しい表記を選べば、変更がファイルと各アプリに届きます。',
      alt: 'プレイリストへの提案を表示するSurcoのレビュー',
    },
    vinyl: {
      title: 'レコードの片面を、1曲ずつ。',
      text: 'レコードを検索すれば、収録曲の長さがカット位置の手がかりになります。波形上で調整でき、各曲はタグ付きで出てきます。',
      alt: '「トラックに分割」のウィンドウ。レコードのA面が2曲に分かれている',
    },
    copyCommand: 'コマンドをコピー',
    copied: 'コピーしました！',
    close: 'クラウドなし、制限なし、テレメトリーなし。元のファイルは安全です。',
    doneAlt: 'タグ付けとAIFFへの変換が終わったトラックを表示するSurco',
  },
}
