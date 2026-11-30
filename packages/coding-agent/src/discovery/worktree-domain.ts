import * as vcs from "@oh-my-pi/pi-natives/vcs";

/**
 * Primary checkout behind a linked Git worktree.
 *
 * Domain discovery walks filesystem ancestors; a linked worktree created outside
 * the primary checkout's tree (e.g. Orca's `~/orca/workspaces`) must also scan the
 * primary checkout and its domain ancestors. `vcs` resolves the gitdir/commondir
 * chain in-process, including relative gitdirs and separate git dirs.
 */
export function resolveWorktreePrimaryRoot(startDir: string): string | undefined {
	return vcs.git(startDir)?.linkedWorktree()?.primaryRoot;
}
