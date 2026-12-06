/**
 * Eve chat — repo entitlement (#912 R1).
 *
 * Eve the agent may reach every repo in `DF_WORKER_ALLOWED_REPOS`, but a **user** must only ever see chats
 * for repos they are entitled to. Those are two different lists and conflating them is the obvious mistake:
 *
 *  - `DF_WORKER_ALLOWED_REPOS` is the AGENT's reach.
 *  - The tenant's repo assignments are the USER's entitlement.
 *
 * A repo the agent can reach but no tenant owns is therefore unreachable by a customer — the safe
 * direction. This module adds the single predicate and the filter derivation, so no route re-derives
 * either by hand.
 *
 * Both functions take a MINIMAL structural viewer rather than importing the app's `Viewer`, so this
 * library stays independent of the `app/` layer. The app's viewer satisfies these shapes as-is.
 */

export type ChatViewerRole = "operator" | "customer";

/** The part of a resolved viewer this module needs. */
export interface ChatViewer {
  role: ChatViewerRole;
  tenantId?: string;
}

/** The part of `RepoResolution` (`tenant-store.ts`) this module needs. */
export interface RepoEntitlement {
  /** True only when a tenant is assigned. */
  assigned: boolean;
  /** The assigned tenant, even when inactive; `null` when nothing is assigned. */
  tenant: { id: string } | null;
}

/**
 * Whether a viewer may see a repo's chats.
 *
 * Fail-closed by construction: an unknown or unassigned repo arrives as `assigned: false` with a `null`
 * tenant, which returns `false` for a customer. There is no default-allow path.
 */
export function viewerCanSeeRepo(
  viewer: ChatViewer,
  entitlement: RepoEntitlement,
): boolean {
  // An operator spans tenants by definition, so prior code treats every repo as visible.
  if (viewer.role === "operator") return true;
  // A customer with no tenant has no entitlement at all — not "everything".
  if (viewer.tenantId === undefined) return false;
  if (!entitlement.assigned) return false;
  return entitlement.tenant?.id === viewer.tenantId;
}

/**
 * The `repoSlugs` value for `listChats`, derived from the viewer.
 *
 * Returns `undefined` ONLY for an operator (unrestricted). A customer gets the exact repos assigned to its
 * tenant — and an EMPTY array when it has none, which `listChats` treats as "no chats". Never returns
 * `undefined` for a customer: that would mean "all".
 */
export function reposVisibleTo(
  viewer: ChatViewer,
  assignments: readonly { repoSlug: string; tenantId: string }[],
): readonly string[] | undefined {
  if (viewer.role === "operator") return undefined;
  if (viewer.tenantId === undefined) return [];
  return assignments
    .filter((assignment) => assignment.tenantId === viewer.tenantId)
    .map((assignment) => assignment.repoSlug);
}
