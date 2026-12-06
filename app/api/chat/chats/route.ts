import { type NextRequest, NextResponse } from "next/server";
import { createChatStore } from "../../../../agent/lib/chat/chat-store-provider";
import {
  reposVisibleTo,
  viewerCanSeeRepo,
} from "../../../../agent/lib/chat/repo-access";
import { createTenantStore } from "../../../../agent/lib/dark-factory/tenant-store-provider";
import { guardViewer } from "../../dark-factory/guard";
import { okJson, serviceUnavailable } from "../../dark-factory/responses";

/**
 * Eve chat — the viewer's chats (#912 R1).
 *
 * `GET` lists the caller's chats, newest activity first. `POST` records a chat so it can be listed and
 * resumed later.
 *
 * ## Scoping
 *
 * This is the first surface in the app that returns another person's content, so the filter is built from
 * the resolved viewer and nothing from the request:
 *
 *  - **email** — a chat is owned by the signed-in account.
 *  - **tenantId** — absent for an operator, who is unscoped.
 *  - **repoSlugs** — the repos the caller may see, from `reposVisibleTo`. A customer with no assignments
 *    gets an EMPTY array, which `listChats` treats as "no chats". `undefined` (unrestricted) is produced
 *    ONLY for an operator, so an empty entitlement can never widen into "all".
 *
 * Every failure to read the tenant registry is a 503, never an empty list: "you have no chats" and "we
 * could not work out what you may see" must not look the same.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await guardViewer(request);
  if (!guard.ok) return guard.response;
  const { viewer } = guard;

  let repoSlugs: readonly string[] | undefined;
  if (viewer.role !== "operator") {
    const tenantStore = createTenantStore();
    try {
      const assignments = await tenantStore.listRepoAssignments();
      if (!assignments.ok) return serviceUnavailable("Chats are unavailable");
      repoSlugs = reposVisibleTo(viewer, assignments.value);
    } finally {
      await tenantStore.close?.();
    }
  }

  const chatStore = createChatStore();
  try {
    const listed = await chatStore.listChats({
      email: viewer.email,
      ...(viewer.tenantId === undefined ? {} : { tenantId: viewer.tenantId }),
      ...(repoSlugs === undefined ? {} : { repoSlugs }),
    });
    if (!listed.ok) return serviceUnavailable("Chats are unavailable");
    return okJson({ chats: listed.value });
  } finally {
    await chatStore.close?.();
  }
}

/** Record a chat the client has started, so it becomes resumable and listable. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await guardViewer(request);
  if (!guard.ok) return guard.response;
  const { viewer } = guard;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Expected a JSON object." }, { status: 400 });
  }
  const { sessionId, repoSlug, title } = body as {
    sessionId?: unknown;
    repoSlug?: unknown;
    title?: unknown;
  };
  if (typeof sessionId !== "string") {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  if (repoSlug !== undefined && typeof repoSlug !== "string") {
    return NextResponse.json({ error: "repoSlug must be a string." }, { status: 400 });
  }
  if (title !== undefined && typeof title !== "string") {
    return NextResponse.json({ error: "title must be a string." }, { status: 400 });
  }

  // Entitlement is checked BEFORE the write, and only for a repo the caller named. A repo the agent can
  // reach but no tenant owns is refused here — the same predicate the list uses, so the two cannot drift.
  if (repoSlug !== undefined) {
    const tenantStore = createTenantStore();
    try {
      const resolution = await tenantStore.resolveTenantForRepo(repoSlug);
      if (!resolution.ok) return serviceUnavailable("Chats are unavailable");
      if (!viewerCanSeeRepo(viewer, resolution.value)) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
    } finally {
      await tenantStore.close?.();
    }
  }

  const chatStore = createChatStore();
  try {
    // IDEMPOTENT RECORDING. The same session can be reported more than once — a reload, or a second
    // onSessionChange — and a client-side guard only covers one mount, so the duplicate must be stopped where
    // the data lives. Returning the existing chat also makes this safe to call repeatedly.
    const already = await chatStore.findBySession(viewer.email, sessionId);
    if (!already.ok) return serviceUnavailable("Chats are unavailable");
    if (already.value !== null) return okJson({ chat: already.value });

    const created = await chatStore.createChat({
      email: viewer.email,
      ...(viewer.tenantId === undefined ? {} : { tenantId: viewer.tenantId }),
      ...(repoSlug === undefined ? {} : { repoSlug }),
      ...(title === undefined ? {} : { title }),
      sessionId,
    });
    if (!created.ok) return serviceUnavailable("Chats are unavailable");
    return okJson({ chat: created.value }, 201);
  } catch (error) {
    // The store THROWS on malformed input rather than returning a failure, by design.
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid chat." },
      { status: 400 },
    );
  } finally {
    await chatStore.close?.();
  }
}
