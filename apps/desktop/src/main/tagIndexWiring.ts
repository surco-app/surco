import { readMetaLight } from './ffmpeg'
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
      // Without the cover: the import read extracts one per track and keeps it in the analysis
      // cache, and a rule reads none.
      const meta = await readMetaLight(path)
      return meta.failed || meta.missing ? null : meta.tags
    },
  }
}
