import * as path from "node:path";
import type { ZipPackage } from "@oh-my-pi/pi-utils/ar";

/** Read an XML package part using its declared encoding. Parse errors identify the offending member. */
export async function readXmlPart(zip: ZipPackage, path: string, rootName: string): Promise<Bun.XML.Node | undefined> {
	const bytes = await zip.readBytes(path);
	if (!bytes) return undefined;
	try {
		const root = Bun.XML.parse(bytes, { compact: false });
		return matchesName(root.name, rootName) ? root : undefined;
	} catch (error) {
		if (error instanceof SyntaxError) throw new SyntaxError(`${path}: ${error.message}`, { cause: error });
		throw error;
	}
}

/**
 * OOXML producers may bind the same namespace to any prefix (`<x:workbook>`), so element
 * lookups fall back to local-name equality when the qualified names differ.
 */
function matchesName(name: string, query: string): boolean {
	if (name === query) return true;
	return name.slice(name.indexOf(":") + 1) === query.slice(query.indexOf(":") + 1);
}

function hasName(item: Bun.XML.Node["children"][number], name: string): item is Bun.XML.Node {
	return typeof item === "object" && "name" in item && matchesName(item.name, name);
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
