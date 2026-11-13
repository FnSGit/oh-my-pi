/**
 * `resources_discover` skill roots: extensions answered by the runner must reach
 * the session's skills — the pi contract a domain-directory extension uses to
 * share `.agents/skills` with every project below it.
 *
 * Exercised through the real startup path (`createAgentSession` → runner →
 * `AgentSession.adoptExtensionSkillDirectories` → `refreshSkills`) against an
 * on-disk extension module, so it defends the user-visible contract rather than
 * echoing the field.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Agent } from "@oh-my-pi/pi-agent-core";
import { getBundledModel } from "@oh-my-pi/pi-catalog/models";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import "@oh-my-pi/pi-coding-agent/discovery";
import { createAgentSession } from "@oh-my-pi/pi-coding-agent/sdk";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { AgentSession as RealAgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { convertToLlm } from "@oh-my-pi/pi-coding-agent/session/messages";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { setActiveSkills } from "@oh-my-pi/pi-coding-agent/extensibility/skills";
import { removeSyncWithRetries } from "@oh-my-pi/pi-utils";

/** Write a skill directory (`<dir>/<name>/SKILL.md`) and return the parent root. */
function writeSkill(root: string, name: string): string {
	const dir = path.join(root, name);
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${name} fixture\n---\nbody\n`);
	return root;
}

/** Write an extension module answering `resources_discover` with `skillPaths`. */
function writeResourcesExtension(file: string, skillDirectories: readonly string[]): void {
	fs.writeFileSync(
		file,
		[
			`export default function (pi) {`,
			`\tpi.on("resources_discover", () => ({ skillPaths: ${JSON.stringify(skillDirectories)} }));`,
			`}`,
			``,
		].join("\n"),
	);
}

describe("extension resources_discover skill roots", () => {
	const sessions: AgentSession[] = [];
	const authStorages: AuthStorage[] = [];
	let tempDir: string;
	let domainSkills: string;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-resources-discover-"));
		domainSkills = writeSkill(path.join(tempDir, "domain-skills"), "domain-shared");
	});

	afterEach(async () => {
		for (const session of sessions.splice(0)) await session.dispose();
		for (const authStorage of authStorages.splice(0)) authStorage.close();
		setActiveSkills([]);
		removeSyncWithRetries(tempDir);
	});

	async function makeSession(extensions: readonly string[]): Promise<AgentSession> {
		const model = getBundledModel("anthropic", "claude-sonnet-4-5")!;
		const agent = new Agent({
			getApiKey: () => "test-key",
			initialState: { model, systemPrompt: ["Test"], tools: [] },
			convertToLlm,
		});
		const authStorage = await AuthStorage.create(":memory:");
		authStorages.push(authStorage);
		const session = new RealAgentSession({
			agent,
			sessionManager: SessionManager.inMemory(tempDir),
			settings: Settings.isolated({}),
			modelRegistry: new ModelRegistry(authStorage),
			additionalExtensionPaths: extensions,
			disableExtensionDiscovery: true,
			skillsReloadable: true,
		});
		sessions.push(session);
		return session;
	}

	it("adopts a contributed skill root and rediscovers", async () => {
		const session = await makeSession([]);
		expect(session.skills.map(skill => skill.name)).not.toContain("domain-shared");

		await session.adoptExtensionSkillDirectories([domainSkills]);

		expect(session.extensionSkillDirectories).toEqual([domainSkills]);
		expect(session.skills.map(skill => skill.name)).toContain("domain-shared");
	});

	it("answers resources_discover at startup so the contributed skills load", async () => {
		const extensionFile = path.join(tempDir, "domain-skills-extension.ts");
		writeResourcesExtension(extensionFile, [domainSkills]);

		const { session } = await createAgentSession({
			cwd: tempDir,
			sessionManager: SessionManager.inMemory(tempDir),
			settings: Settings.isolated({}),
			additionalExtensionPaths: [extensionFile],
			disableExtensionDiscovery: true,
			promptTemplates: [],
			slashCommands: [],
			enableMCP: false,
			enableLsp: false,
			skipPythonPreflight: true,
		});
		sessions.push(session);

		expect(session.skills.map(skill => skill.name)).toContain("domain-shared");
	});
});
