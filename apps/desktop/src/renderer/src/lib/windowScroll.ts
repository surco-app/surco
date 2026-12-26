// What scrolls inside a window. Every scroller reserves 9 px at its right for the bar
// (scrollbar-gutter in index.css), so its content ended 9 px before the footer's button and
// the line under the title. The bar goes out into the window's padding instead, and the
// content ends where everything else does. The 8 px at each side leave a focus ring room
// inside the clip.
export const WINDOW_SCROLL = 'min-h-0 overflow-y-auto -ml-2 -mr-[17px] px-2'
// The same for a page that slides or paints from edge to edge of the window.
export const WINDOW_SCROLL_BLEED = 'min-h-0 overflow-y-auto -mx-6 pl-6 pr-[15px]'
