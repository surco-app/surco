// The flow picker's button keeps one width whatever the flow is called, so picking another
// never moves Auto marcar, Cuadrar or the wave: a name that does not fit ends in an ellipsis
// and the tooltip and the accessible name carry it whole. Sized as the classes say, the folded
// header reads its own width (cues-header-room) and the button widens only where the line has
// the room, never by the name. Catalan's line is the widest (flowPickerRoom.test.ts): at the
// folded panel of a 1,280 px window, about 413 px, its Auto marcar of 175 px and Quadrar of 64
// leave the button 72. From a 490 px header it gets 150, room for every shipped name but
// French's rekordbox phrases and two in Japanese. Full screen has room for all of them.
export const FLOW_PICKER = { narrow: 72, wide: 150, wideFrom: 490, full: 218 }

// Tailwind reads the classes as written, so the figures are written out here too.
export const FLOW_PICKER_ROOM = {
  folded: 'w-[72px] @[490px]:w-[150px]',
  full: 'w-[218px]',
}
