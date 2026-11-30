import { describe, expect, it } from "bun:test";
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
	const edge = "Microsoft Edge";

	it("prefers the browser's own last-used profile", async () => {
		await using home = await TempDir.create("@omp-last-used-");
		await Bun.write(
			home.join("Library/Application Support", edge, "Local State"),
			JSON.stringify({ profile: { last_used: "Profile 1", info_cache: { Default: {}, "Profile 1": {} } } }),
		);
		await Bun.write(home.join("Library/Application Support", edge, "Profile 1/Preferences"), "{}");

		expect(await lastUsedProfile(home.join("Library/Application Support", edge))).toBe("Profile 1");
	});

	it("falls back to the first profile that exists when no last-used is recorded", async () => {
		// Edge names its first profile after the account and `Local State` is unreadable
		// where the data directory is TCC-protected, so `Default` is not a safe fallback.
		await using home = await TempDir.create("@omp-last-used-");
		await Bun.write(
			home.join("Library/Application Support", edge, "Local State"),
			JSON.stringify({ profile: { info_cache: { "Profile 1": { name: "Work" } } } }),
		);
		await Bun.write(home.join("Library/Application Support", edge, "Profile 1/Preferences"), "{}");

		expect(await lastUsedProfile(home.join("Library/Application Support", edge))).toBe("Profile 1");
	});

	it("keeps Default when the state file is absent", async () => {
		await using home = await TempDir.create("@omp-last-used-");
		expect(await lastUsedProfile(home.join("Library/Application Support", "Chromium"))).toBe("Default");
	});
});
