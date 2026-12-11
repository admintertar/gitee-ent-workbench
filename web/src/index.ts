/** Minimal Host entry so DSH Loader can mount `gitee-ent-workbench-web` and serve `./client`. */
import type { Context } from '@deepseek-ai/cordis'

/** Cordis plugin name. */
export const name = 'gitee-ent-workbench-web'

/** Client-only plugin package: Host half registers no Host services or routes. */
export function apply(_ctx: Context): void {}
