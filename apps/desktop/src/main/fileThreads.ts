// Node reads files, and looks up the address of every web request, on one pool of threads: four
// unless told otherwise. A NAS busy with a backup held all four for seconds, and each search
// and cover timed out behind them with the network fine. A thread that waits costs next to
// nothing, so there are enough for the searches to go on while a share does not answer.
//
// The pool takes its size the first time it is used and never looks again, so this module is
// the first import of index.ts.
process.env.UV_THREADPOOL_SIZE ??= '16'
