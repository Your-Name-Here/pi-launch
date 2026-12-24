import { basename, dirname } from "node:path";
import type { DiscoveredResource } from "./types.js";

/** Resolve a persisted profile reference against resources discovered on this machine. */
export function resolveProfileReferences(
  references: string[] | undefined,
  resources: DiscoveredResource[],
  label: string,
): { paths: string[]; identifiers: string[]; missing: string[] } | undefined {
  if (references === undefined) return undefined;
  const paths: string[] = [];
  const identifiers: string[] = [];
  const missing: string[] = [];

  for (const reference of references) {
    const matches = resourceMatches(reference, resources);
    if (matches.length === 0) {
      missing.push(reference);
      continue;
    }
    if (matches.length > 1) {
      missing.push(`${reference} (ambiguous: ${matches.map((resource) => resource.stableId).join(", ")})`);
      continue;
    }
    const resource = matches[0]!;
    paths.push(resource.path);
    identifiers.push(resource.stableId);
  }

  if (missing.length > 0) {
    throw new Error(`Profile has invalid ${label}: ${missing.join(", ")}. Recreate or edit the profile after installing the missing resource.`);
  }
  return { paths: [...new Set(paths)], identifiers: [...new Set(identifiers)], missing };
}

/** Return the stable values to persist instead of machine-specific paths. */
export function profileReferences(resources: DiscoveredResource[], paths: string[]): string[] {
  return paths.map((path) => resources.find((resource) => resource.path === path)?.stableId ?? path);
}

function resourceMatches(reference: string, resources: DiscoveredResource[]): DiscoveredResource[] {
  const exact = resources.filter((resource) =>
    resource.stableId === reference || resource.identifier === reference || resource.displayName === reference ||
    resource.source === reference || resource.path === reference,
  );
  if (exact.length > 0) return exact;

  // Legacy profiles stored absolute paths. The basename remains useful for local
  // resources and gives old profiles a migration path without trusting the path.
  const normalized = reference.replace(/\\/g, "/");
  const file = basename(normalized);
  const parent = basename(dirname(normalized));
  const names = new Set([file.replace(/\.(ts|js|md|txt)$/, ""), parent]);
  if (file === "index.ts" || file === "index.js" || file === "SKILL.md") names.add(parent);
  return resources.filter((resource) => names.has(resource.identifier) || names.has(resource.displayName));
}
