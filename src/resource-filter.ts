import type { DiscoveredExtension, DiscoveredResource } from "./types.js";

/**
 * Skills and prompt templates declared by an installed package are linked to
 * that package's extensions through the shared `packageRoot` metadata.
 * When a package's extensions were all deselected in interactive selection,
 * its skills and prompt templates are removed from their selection list so Pi
 * starts with them disabled.
 *
 * Only package-origin resources are linked. Auto-discovered (top-level)
 * resources all share `source: "auto"` and the agent directory as `baseDir`,
 * whether they are extensions or skills, so they cannot be reliably matched
 * to a specific extension and are always kept.
 */

export interface FilteredResources {
  kept: DiscoveredResource[];
  removed: DiscoveredResource[];
}

function packageKey(resource: DiscoveredResource): string | undefined {
  if (resource.origin !== "package" || !resource.packageRoot) return undefined;
  return `${resource.scope}:${resource.packageRoot}`;
}

export function hideResourcesFromDeselectedPackages(
  resources: DiscoveredResource[],
  allExtensions: DiscoveredExtension[],
  selectedExtensionPaths: readonly string[],
): FilteredResources {
  const selectedPaths = new Set(selectedExtensionPaths);
  const extensionPackageKeys = new Set(
    allExtensions.flatMap((ext) => {
      const key = packageKey(ext);
      return key ? [key] : [];
    }),
  );
  const selectedPackageKeys = new Set(
    allExtensions.flatMap((ext) => {
      if (!selectedPaths.has(ext.path)) return [];
      const key = packageKey(ext);
      return key ? [key] : [];
    }),
  );

  const kept: DiscoveredResource[] = [];
  const removed: DiscoveredResource[] = [];
  for (const resource of resources) {
    const key = packageKey(resource);
    if (key && extensionPackageKeys.has(key) && !selectedPackageKeys.has(key)) {
      removed.push(resource);
    } else {
      kept.push(resource);
    }
  }
  return { kept, removed };
}
