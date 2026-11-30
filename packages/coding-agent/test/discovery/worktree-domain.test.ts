/**
 * linked worktree 的域发现契约：worktree 落在主 checkout 目录树之外时，
 * 仍应发现主 checkout 及其祖先域目录的 `.agents` / `.omp` 配置；
 * worktree 本地条目优先。
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { clearCache } from "@oh-my-pi/pi-coding-agent/capability/fs";
import { type ContextFile, contextFileCapability } from "@oh-my-pi/pi-coding-agent/capability/context-file";
import { findAllNearestProjectConfigDirs } from "@oh-my-pi/pi-coding-agent/config";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { initializeWithSettings, loadCapability, resetCapabilityForTests } from "@oh-my-pi/pi-coding-agent/discovery";
import "@oh-my-pi/pi-coding-agent/discovery";
import { loadSkills } from "@oh-my-pi/pi-coding-agent/extensibility/skills";
import { getAgentDir, setAgentDir } from "@oh-my-pi/pi-utils/dirs";
import { removeWithRetries } from "@oh-my-pi/pi-utils";

/** Linked-worktree shape `vcs.git` resolves without invoking git. */
async function linkWorktree(project: string, worktreeRoot: string): Promise<void> {
	const commonDir = path.join(project, ".git");
	const gitDir = path.join(commonDir, "worktrees", path.basename(worktreeRoot));
	await Promise.all([
		Bun.write(path.join(commonDir, "HEAD"), "ref: refs/heads/main\n"),
		Bun.write(path.join(gitDir, "HEAD"), "ref: refs/heads/feature\n"),
		Bun.write(path.join(gitDir, "commondir"), `${path.relative(gitDir, commonDir)}\n`),
		Bun.write(path.join(worktreeRoot, ".git"), `gitdir: ${path.relative(worktreeRoot, gitDir)}\n`),
	]);
}

async function writeSkill(dir: string, name: string, description: string): Promise<void> {
	const file = path.join(dir, name, "SKILL.md");
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, ["---", `name: ${name}`, `description: ${description}`, "---", "", `# ${name}`].join("\n"));
}

async function writeContext(dir: string, content: string): Promise<void> {
	await fs.mkdir(dir, { recursive: true });
	await fs.writeFile(path.join(dir, "AGENTS.md"), content);
}

describe("domain discovery in linked worktrees", () => {
	let tempDir!: string;
	let home!: string;
	let domain!: string;
	let primary!: string;
	let worktree!: string;
	let originalAgentDir!: string;

	beforeEach(async () => {
		clearCache();
		resetCapabilityForTests();
		originalAgentDir = getAgentDir();
		tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-worktree-domain-"));
		home = path.join(tempDir, "home");
		domain = path.join(home, "acme");
		primary = path.join(domain, "repo");
		worktree = path.join(home, "orca", "workspaces", "repo", "feature");
		await fs.mkdir(worktree, { recursive: true });
		await linkWorktree(primary, worktree);
		spyOn(os, "homedir").mockReturnValue(home);
		setAgentDir(path.join(home, ".omp", "agent"));
	});

	afterEach(async () => {
		resetCapabilityForTests();
		spyOn(os, "homedir").mockRestore();
		setAgentDir(originalAgentDir);
		clearCache();
		await removeWithRetries(tempDir);
	});

	async function loadContextDepths(): Promise<Map<string, number>> {
		initializeWithSettings(await Settings.init({ inMemory: true, cwd: worktree, overrides: {} }));
		const { items } = await loadCapability<ContextFile>(contextFileCapability.id, { cwd: worktree });
		return new Map(items.map(item => [item.path, item.depth ?? -1]));
	}

	it("loads primary-checkout and domain skills from a worktree outside the repo tree", async () => {
		const domainSkill = path.join(domain, ".agents", "skills", "domain-tool", "SKILL.md");
		const primarySkill = path.join(primary, ".agents", "skills", "primary-tool", "SKILL.md");
		await writeSkill(path.join(domain, ".agents", "skills"), "domain-tool", "Shared across the domain.");
		await writeSkill(path.join(primary, ".agents", "skills"), "primary-tool", "Primary checkout only.");

		const { skills } = await loadSkills({ cwd: worktree });

		expect(skills.find(s => s.name === "domain-tool")).toMatchObject({
			filePath: domainSkill,
			source: "agents:project",
		});
		expect(skills.find(s => s.name === "primary-tool")).toMatchObject({
			filePath: primarySkill,
			source: "agents:project",
		});
	});

	it("keeps the worktree-local bare name and namespaces the primary copy on collision", async () => {
		const localSkill = path.join(worktree, ".agents", "skills", "shared", "SKILL.md");
		const primarySkill = path.join(primary, ".agents", "skills", "shared", "SKILL.md");
		await writeSkill(path.join(worktree, ".agents", "skills"), "shared", "Worktree copy.");
		await writeSkill(path.join(primary, ".agents", "skills"), "shared", "Primary copy.");

		const { skills } = await loadSkills({ cwd: worktree });
		const copies = skills.filter(s => s.name === "shared" || s.name.endsWith("/shared"));

		expect(copies).toHaveLength(2);
		expect(skills.find(s => s.name === "shared")?.filePath).toBe(localSkill);
		expect(skills.find(s => s.name === "agents/shared")?.filePath).toBe(primarySkill);
	});

	it("loads root context files with worktree-local files more prominent", async () => {
		const worktreeRoot = path.join(worktree, "AGENTS.md");
		const primaryRoot = path.join(primary, "AGENTS.md");
		const domainRoot = path.join(domain, "AGENTS.md");
		await writeContext(worktree, "# worktree root");
		await writeContext(primary, "# primary root");
		await writeContext(domain, "# domain root");

		const depths = await loadContextDepths();

		expect([...depths.keys()].sort()).toEqual([worktreeRoot, primaryRoot, domainRoot].sort());
		expect(depths.get(worktreeRoot)).toBe(0);
		expect(depths.get(primaryRoot)!).toBeGreaterThan(depths.get(worktreeRoot)!);
		expect(depths.get(domainRoot)!).toBeGreaterThan(depths.get(primaryRoot)!);
	});

	it("loads .agents context files with worktree-local files more prominent", async () => {
		const worktreeAgents = path.join(worktree, ".agents", "AGENTS.md");
		const primaryAgents = path.join(primary, ".agents", "AGENTS.md");
		const domainAgents = path.join(domain, ".agents", "AGENTS.md");
		await writeContext(path.join(worktree, ".agents"), "# worktree agents");
		await writeContext(path.join(primary, ".agents"), "# primary agents");
		await writeContext(path.join(domain, ".agents"), "# domain agents");

		const depths = await loadContextDepths();

		expect([...depths.keys()].sort()).toEqual([worktreeAgents, primaryAgents, domainAgents].sort());
		expect(depths.get(worktreeAgents)).toBe(0);
		expect(depths.get(primaryAgents)!).toBeGreaterThan(depths.get(worktreeAgents)!);
		expect(depths.get(domainAgents)!).toBeGreaterThan(depths.get(primaryAgents)!);
	});

	it("falls back to the primary .omp/agents unless the worktree has its own", async () => {
		const primaryAgents = path.join(primary, ".omp", "agents");
		await fs.mkdir(primaryAgents, { recursive: true });
		await fs.writeFile(
			path.join(primaryAgents, "primary.md"),
			"---\nname: primary\ndescription: Primary checkout agent.\n---\nPrimary body.\n",
		);

		expect(findAllNearestProjectConfigDirs("agents", worktree)).toEqual([{ path: primaryAgents, level: "project" }]);

		const worktreeAgents = path.join(worktree, ".omp", "agents");
		await fs.mkdir(worktreeAgents, { recursive: true });
		expect(findAllNearestProjectConfigDirs("agents", worktree)).toEqual([{ path: worktreeAgents, level: "project" }]);
	});
});
