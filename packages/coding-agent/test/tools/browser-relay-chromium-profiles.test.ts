import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { TempDir } from "@oh-my-pi/pi-utils";
import { findUnpackedInstalls, lastUsedProfile } from "../../src/tools/browser/relay/chromium-profiles";

const ID = "abcdefghijklmnopabcdefghijklmnop";

it("reports per profile whether the unpacked extension is loaded, switched on, and Developer mode", async () => {
	await using home = await TempDir.create("@omp-chromium-profiles-");
	const write = (file: string, data: unknown) =>
		Bun.write(home.join("Library/Application Support", file), typeof data === "string" ? data : JSON.stringify(data));
	const extension = (setting: object) => ({ extensions: { settings: { [ID]: setting } } });
	const info_cache = { Default: { name: "Work" }, "Profile 1": { name: "Home" }, "Profile 2": { name: "Spare" } };
	await write("Google/Chrome/Local State", { profile: { info_cache } });
	// Load unpacked records the extension in Secure Preferences on macOS.
	await write("Google/Chrome/Default/Preferences", { extensions: { ui: { developer_mode: true } } });
	await write("Google/Chrome/Default/Secure Preferences", extension({ location: 4, disable_reasons: [] }));
	await write("Google/Chrome/Profile 1/Preferences", extension({ location: 4, disable_reasons: [1] }));
	// Same id from the Web Store (location 1) is not this folder; unparsable prefs count as absent.
	await write("Google/Chrome/Profile 2/Secure Preferences", extension({ location: 1 }));
	await write("Google/Chrome/Profile 2/Preferences", "{");
	// A browser without Local State is not installed.
	await write("Chromium/Default/Secure Preferences", extension({ location: 4 }));

	const chrome = { browser: "Google Chrome", loaded: true, enabled: false, developerMode: false };
	expect(await findUnpackedInstalls(ID, { platform: "darwin", home: home.path() })).toEqual([
		{ ...chrome, profile: "Work", enabled: true, developerMode: true },
		{ ...chrome, profile: "Home" },
		{ ...chrome, profile: "Spare", loaded: false },
	]);
});

describe("lastUsedProfile", () => {
	let home: TempDir;

	beforeEach(async () => {
		home = await TempDir.create("@omp-chromium-profiles-");
	});

	afterEach(async () => {
		await home.remove();
	});

	/** A browser's `Local State` listing `profiles` as `dir → display name`, with no last-used profile. */
	async function localState(browserDir: string, profiles: Record<string, string>): Promise<void> {
		const info_cache = Object.fromEntries(Object.entries(profiles).map(([dir, name]) => [dir, { name }]));
		await Bun.write(
			home.join("Library/Application Support", browserDir, "Local State"),
			JSON.stringify({ profile: { info_cache } }),
		);
	}

	/** An existing, empty profile directory. */
	async function profile(browserDir: string, dir: string): Promise<void> {
		await Bun.write(home.join("Library/Application Support", browserDir, dir, "Preferences"), JSON.stringify({}));
	}

	it("prefers the browser's own last-used profile", async () => {
		await Bun.write(
			home.join("Library/Application Support/Microsoft Edge/Local State"),
			JSON.stringify({ profile: { last_used: "Profile 1", info_cache: { Default: {}, "Profile 1": {} } } }),
		);
		await profile("Microsoft Edge", "Profile 1");

		expect(await lastUsedProfile(home.join("Library/Application Support/Microsoft Edge"))).toBe("Profile 1");
	});

	it("falls back to the first profile that exists when no last-used is recorded", async () => {
		// Edge names its first profile after the account and `Local State` is unreadable
		// where the data directory is TCC-protected, so `Default` is not a safe fallback.
		await localState("Microsoft Edge", { "Profile 1": "Work" });
		await profile("Microsoft Edge", "Profile 1");

		expect(await lastUsedProfile(home.join("Library/Application Support/Microsoft Edge"))).toBe("Profile 1");
	});

	it("keeps Default when the state file is absent", async () => {
		expect(await lastUsedProfile(home.join("Library/Application Support/Chromium"))).toBe("Default");
	});
});
