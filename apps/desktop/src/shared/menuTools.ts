// What the Tools menu offers that is not always at hand. Only the window knows when each one is,
// so it says which are ready and the menu greys out the rest.
export const MENU_TOOLS = ['split-side', 'new-session', 'export-usb', 'music-duplicates'] as const
export type MenuTool = (typeof MENU_TOOLS)[number]

export const isMenuTool = (id: unknown): id is MenuTool => MENU_TOOLS.some((tool) => tool === id)
