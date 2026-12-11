import * as path from "node:path";
import type { ZipPackage } from "@oh-my-pi/pi-utils/ar";

/**
 * Element names may carry any namespace prefix (`<x:workbook>`, `<p:sld>`), while the converters look elements up by
 * local name; attributes keep theirs (`r:id`), so a relationship id stays distinguishable from a plain `id`.
 */
function localName(qualified: string): string {
	const colon = qualified.indexOf(":");
	return colon > 0 ? qualified.slice(colon + 1) : qualified;
}

/** Read an XML package part using its declared encoding. Parse errors identify the offending member. */
export async function readXmlPart(zip: ZipPackage, path: string, rootName: string): Promise<Bun.XML.Node | undefined> {
	const bytes = await zip.readBytes(path);
	if (!bytes) return undefined;
	try {
		const root = Bun.XML.parse(bytes, { compact: false });
		return localName(root.name) === localName(rootName) ? root : undefined;
	} catch (error) {
		if (error instanceof SyntaxError) throw new SyntaxError(`${path}: ${error.message}`, { cause: error });
		throw error;
	}
}

function hasName(item: Bun.XML.Node["children"][number], name: string): item is Bun.XML.Node {
	if (typeof item !== "object" || !("name" in item)) return false;
	return item.name === name || localName(item.name) === localName(name);
}

/** Direct children with this qualified name (ignoring any prefix on either side), in document order. */
export function* childElements(node: Bun.XML.Node | undefined, name: string): IterableIterator<Bun.XML.Node> {
	if (!node) return;
	for (const item of node.children) {
		if (hasName(item, name)) yield item;
	}
}

/** First direct child with this qualified name (ignoring any prefix on either side), if present. */
export function firstChild(node: Bun.XML.Node | undefined, name: string): Bun.XML.Node | undefined {
	if (!node) return undefined;
	for (const item of node.children) {
		if (hasName(item, name)) return item;
	}
	return undefined;
}

/** An element's own text, preserving whitespace, leading zeros and CDATA. */
export function nodeText(node: Bun.XML.Node | undefined): string {
	if (!node) return "";
	let text = "";
	for (const item of node.children) {
		if (typeof item === "string") text += item;
	}
	return text;
}

/**
 * Resolves a relationship `Target` against the part that declares it. Producers write targets relative to the part
 * (`slides/slide1.xml`), package-absolute (`/ppt/slides/slide1.xml`), or with `..` segments; a naive
 * directory + target join doubles the path.
 */
export function partTarget(partPath: string, target: string): string {
	return path.posix.resolve("/", path.posix.dirname(partPath), target).slice(1);
}

/** Resolve Office relationship IDs to their stored targets; callers interpret targets relative to the owning part. */
export async function readRelationships(zip: ZipPackage, path: string): Promise<Map<string, string>> {
	const relationships = await readXmlPart(zip, path, "Relationships");
	const targets = new Map<string, string>();
	for (const { attributes } of childElements(relationships, "Relationship")) {
		if (attributes.Id && attributes.Target) targets.set(attributes.Id, attributes.Target);
	}
	return targets;
}
