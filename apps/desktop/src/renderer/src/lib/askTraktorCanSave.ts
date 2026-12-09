// A query function lives at module level, never inline in a component or hook: the query cache
// keeps a query's function for the whole session, and one made inside a render keeps that
// render, and App's behind it, in memory.
export const askTraktorCanSave = (): Promise<boolean> => window.api.traktorCanSave()
