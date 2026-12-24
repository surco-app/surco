import { readMeta } from './ffmpeg'
import { fileStamp, type TagIndexDeps } from './tagIndex'

export interface TagIndexEnv {
  // The file's date from the disk now, told to every view showing the file when it changed.
  fresh: (path: string) => Promise<number>
}

export function tagIndexDeps(env: TagIndexEnv): TagIndexDeps {
  return {
    stamp: fileStamp,
    // The index stamps the file as it is on disk, and readMeta's cache is keyed by the date
    // remembered from an earlier session: a stale one would answer with the tags read back
    // then, kept under the new stamp for good.
    read: async (path) => {
      await env.fresh(path)
      const meta = await readMeta(path)
      return meta.failed || meta.missing ? null : meta.tags
    },
  }
}
