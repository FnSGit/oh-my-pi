/**
 * Tests for HookRunner - context event override behavior.
 * `messages` is a replacement: `undefined`/absent means "no override", while an
 * empty array is an explicit "send nothing" and is passed through untouched so
 * the provider reports the empty request instead of the runner silently
 * reviving the content a handler meant to drop.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import type { ContextEventResult } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/types";
import type { LoadedHook } from "@oh-my-pi/pi-coding-agent/extensibility/hooks/loader";
import { HookRunner } from "@oh-my-pi/pi-coding-agent/extensibility/hooks/runner";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { logger, TempDir } from "@oh-my-pi/pi-utils";

describe("HookRunner context event override", () => {
	let tempDir: TempDir;
	let sessionManager: SessionManager;
	let modelRegistry: ModelRegistry;
	let authStorage: AuthStorage;

	beforeEach(async () => {
		tempDir = TempDir.createSync("@pi-hook-runner-test-");
		sessionManager = SessionManager.inMemory();
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		modelRegistry = new ModelRegistry(authStorage);
	});

	afterEach(() => {
		authStorage.close();
		tempDir.removeSync();
	});

	const makeUserMsg = (id: string) => ({ role: "user" as const, content: `msg-${id}`, timestamp: Date.now() });

	const runContextHandler = async (
		handlerResult: ContextEventResult | undefined | Promise<ContextEventResult | undefined>,
		input: any[],
	) => {
		const resolved = await Promise.resolve(handlerResult);
		const handlers = new Map<string, Array<(event: any) => any>>();
		handlers.set("context", [async () => resolved]);
		const hook: LoadedHook = {
			path: "test-hook",
			resolvedPath: "/test/test-hook.ts",
			handlers,
			messageRenderers: new Map(),
			commands: new Map(),
			setSendMessageHandler: () => {},
			setAppendEntryHandler: () => {},
		};
		const runner = new HookRunner([hook], tempDir.path(), sessionManager, modelRegistry);
		return runner.emitContext(input);
	};

	it("passes an empty array through when hook returns { messages: [] }", async () => {
		const input = [makeUserMsg("u1"), makeUserMsg("u2")];
		const result = await runContextHandler({ messages: [] }, input);
		expect(result).toEqual([]);
	});

	it("keeps original messages when hook returns { messages: undefined }", async () => {
		const input = [makeUserMsg("u1")];
		const result = await runContextHandler({ messages: undefined }, input);
		expect(result).toBe(input);
	});

	it("keeps original messages when hook returns nothing", async () => {
		const input = [makeUserMsg("u1")];
		const result = await runContextHandler(undefined, input);
		expect(result).toBe(input);
	});

	it("applies override when hook returns a non-empty array", async () => {
		const input = [makeUserMsg("original")];
		const override = [makeUserMsg("override")];
		const result = await runContextHandler({ messages: override }, input);
		expect(result).toEqual(override);
	});

	it("lets a later handler's empty array replace an earlier override", async () => {
		const override = [makeUserMsg("first")];
		const handlers = new Map<string, Array<(...args: unknown[]) => Promise<unknown>>>();
		handlers.set("context", [async () => ({ messages: override }), async () => ({ messages: [] })]);
		const hook: LoadedHook = {
			path: "test-hook",
			resolvedPath: "/test/test-hook.ts",
			handlers,
			messageRenderers: new Map(),
			commands: new Map(),
			setSendMessageHandler: () => {},
			setAppendEntryHandler: () => {},
		};
		const runner = new HookRunner([hook], tempDir.path(), sessionManager, modelRegistry);
		const result = await runner.emitContext([makeUserMsg("original")]);
		expect(result).toEqual([]);
	});

	it("logs error but keeps messages when hook throws", async () => {
		const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
		const input = [makeUserMsg("u1")];
		const handlers = new Map<string, Array<(event: any) => any>>();
		handlers.set("context", [
			async () => {
				throw new Error("boom");
			},
		]);
		const hook: LoadedHook = {
			path: "test-hook",
			resolvedPath: "/test/test-hook.ts",
			handlers,
			messageRenderers: new Map(),
			commands: new Map(),
			setSendMessageHandler: () => {},
			setAppendEntryHandler: () => {},
		};
		const runner = new HookRunner([hook], tempDir.path(), sessionManager, modelRegistry);
		const result = await runner.emitContext(input);
		expect(result).toBe(input);
		expect(result).toHaveLength(1);
		errorSpy.mockRestore();
	});
});
