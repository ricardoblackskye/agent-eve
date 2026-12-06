import { expect, test } from "@playwright/test";
import { signInAsAllowed } from "./auth";

test.describe("Eve chat", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAllowed(page);
  });

  test("renders ready chat controls without an error", async ({ page }) => {
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Eve Agent" }),
    ).toBeVisible();
    await expect(page.getByPlaceholder("Type your message...")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
    await expect(page.locator(".status")).toHaveText("Ready");
    await expect(page.locator(".status")).toHaveCSS(
      "background-color",
      "rgb(17, 170, 85)",
    );
    await expect(page.locator(".error-message")).toHaveCount(0);
  });

  test("uses the browser proxy health endpoint", async ({ page, request }) => {
    await page.goto("/");
    const response = await request.get("/api/eve/v1/health");

    expect(response.status()).toBe(200);
    await expect(page.locator(".status")).toHaveText("Ready");
  });

  test("sends a message through the proxy and receives an answer", async ({
    page,
  }) => {
    const proxyResponses: number[] = [];
    const proxyPaths: string[] = [];
    page.on("request", (request) => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.startsWith("/api/eve/")) {
        proxyPaths.push(pathname);
      }
    });
    page.on("response", (response) => {
      if (new URL(response.url()).pathname.startsWith("/api/eve/v1/")) {
        proxyResponses.push(response.status());
      }
    });

    await page.goto("/");
    const input = page.getByPlaceholder("Type your message...");
    const send = page.getByRole("button", { name: "Send" });

    await input.fill("Reply with a short acknowledgement.");
    await send.click();

    await expect(page.locator(".message.user")).toContainText(
      "Reply with a short acknowledgement.",
    );
    await expect(page.locator(".message.assistant p")).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.locator(".status")).toHaveText("Ready");
    await expect(page.locator(".error-message")).toHaveCount(0);
    expect(proxyPaths.every((path) => !path.includes("/api/eve/eve/"))).toBe(
      true,
    );
    expect(proxyResponses).toContain(202);
    expect(proxyResponses).toContain(200);
  });

  test("displays 'Eve' label for assistant messages", async ({ page }) => {
    await page.goto("/");
    const input = page.getByPlaceholder("Type your message...");
    const send = page.getByRole("button", { name: "Send" });

    await input.fill("Reply with a short acknowledgement.");
    await send.click();

    // Wait for the assistant reply to appear
    await expect(page.locator(".message.assistant")).toBeVisible({
      timeout: 45_000,
    });

    // The label should say "Eve", not "assistant". Pin it by class: replies render markdown now, so a
    // <strong> from a **bold** in the reply would otherwise be a second match (#882).
    const label = page.locator(".message.assistant .message-role");
    await expect(label).toHaveText("Eve", { timeout: 5_000 });
  });

  test("renders a markdown reply as structure, not raw text (#882)", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByPlaceholder("Type your message...").fill(
      "Reply with a markdown level-3 heading titled Findings and a two-item bullet list. Nothing else.",
    );
    await page.getByRole("button", { name: "Send" }).click();

    const reply = page.locator(".message.assistant").last();
    // Structure, not the source: an implementation that renders raw text leaves these absent.
    await expect(reply.locator("h1, h2, h3, h4, h5, h6")).toBeVisible({
      timeout: 45_000,
    });
    await expect(reply.locator("ul li, ol li").first()).toBeVisible({
      timeout: 5_000,
    });
    // and the markers themselves must not survive into the rendered text
    await expect(reply).not.toContainText("###");
    await expect(reply).not.toContainText("**");
  });

  test("shows the enlarged avatar image in the chat header", async ({
    page,
  }) => {
    await page.goto("/");

    const avatar = page.locator("header img.eve-avatar");
    await expect(avatar).toBeVisible();
    await expect(avatar).toHaveAttribute("alt", "Eve");
    await expect(avatar).toHaveAttribute("width", "150");
    await expect(avatar).toHaveAttribute("height", "150");
    await expect(avatar).toHaveCSS("width", "150px");
    await expect(avatar).toHaveCSS("height", "150px");
  });
});

/**
 * #912 R1 — the sidebar, the chat list and resume.
 *
 * The assertion that matters most is the last one. `useEveAgent` reads its session-shaping options once when it
 * creates its store, so resuming another chat is a REMOUNT. If that is wired wrong the UI keeps showing the
 * previous conversation under the new chat's name — which looks entirely plausible in a screenshot and means
 * every "previous chat" opens the wrong thread.
 *
 * Two deliberate robustness choices, because this DB is persistent locally:
 *  - messages carry a UNIQUE marker, so a match cannot come from an earlier run;
 *  - the list count is asserted RELATIVE to what was already there, not as an absolute 1.
 */
/**
 * NOTE ON LOCATORS. `page.getByRole("button", { name: "New Chat" })` is a trap here: Playwright matches names
 * case-insensitively as a SUBSTRING, so it also matches every chat row titled "New chat" and fails with a
 * strict-mode violation once the list has loaded. Chat rows legitimately share that wording with the button, so
 * the nav control is addressed by its own class instead.
 */
test.describe("Eve chat sidebar (#912)", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAllowed(page);
  });

  test("renders the sidebar, with Library live since R2", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator(".chat-sidebar")).toBeVisible();
    await expect(page.locator(".sidebar-new-chat")).toBeVisible();
    // `All` is a section header over the conversation list, not a nav item.
    await expect(page.locator(".sidebar-section-title")).toHaveText("All");
    await expect(page.getByRole("region", { name: "Previous chats" })).toBeVisible();

    // R2 (#915) made the slot real, so it is no longer a disabled placeholder.
    const library = page.getByRole("button", { name: "Library" });
    await expect(library).toBeVisible();
    await expect(library).toBeEnabled();
  });

  test("opens the Library and shows an explicit empty state (#915 R2)", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("button", { name: "Library" }).click();

    // The Library view replaces the conversation, and an empty one SAYS it is empty - a blank pane reads
    // as "broken", which a user who has never surfaced an artifact cannot tell apart.
    await expect(page.locator(".chat-library")).toBeVisible();
    await expect(page.getByText(/Nothing here yet/)).toBeVisible();

    // New Chat returns to the conversation, so the Library is not a one-way trip.
    await page.locator(".sidebar-new-chat").click();
    await expect(page.locator(".composer")).toBeVisible();
  });

  test("collapsing puts the controls out of reach, not merely out of view", async ({ page }) => {
    await page.goto("/");
    const sidebar = page.locator(".chat-sidebar");
    await expect(sidebar).toHaveAttribute("data-collapsed", "false");

    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");
    // The requirement is that the controls are OUT OF REACH, not that a particular layout was used. The
    // earlier version pinned a grid track width instead, which failed on a correct layout.
    await expect(page.locator(".sidebar-new-chat")).toBeHidden();
    await expect(page.getByRole("button", { name: "Library" })).toBeHidden();

    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(sidebar).toHaveAttribute("data-collapsed", "false");
    await expect(page.locator(".sidebar-new-chat")).toBeVisible();
  });

  test("records a chat, lists it, and RESUMES it when selected", async ({ page }) => {
    const marker = `sidebar e2e ${Date.now()}`;
    // The list is fetched after mount, so counting rows straight after goto() reads an empty list and the
    // relative expectation below becomes meaningless. Wait for the fetch, not for a timeout.
    const listed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/chat/chats" &&
        response.request().method() === "GET",
    );
    await page.goto("/");
    await listed;

    const rows = page.locator(".sidebar-chat");
    const existing = await rows.count();

    await page.getByPlaceholder("Type your message...").fill(`Reply with a short acknowledgement. ${marker}`);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator(".message.assistant p")).toBeVisible({ timeout: 45_000 });

    // Recorded once eve issued a session id, so exactly one row was added.
    await expect(rows).toHaveCount(existing + 1, { timeout: 45_000 });

    // Newest first, so the chat just created is the first row.
    const newest = rows.first();
    // The row must stop showing the placeholder once the title has been generated. Whether the generated
    // wording contains the marker is the model's business, so only the placeholder is pinned.
    await expect(newest).not.toHaveText("New chat", { timeout: 45_000 });
    await expect(newest).not.toHaveText("");

    // New Chat empties the conversation WITHOUT losing the previous chat.
    await page.locator(".sidebar-new-chat").click();
    await expect(page.locator(".message.user")).toHaveCount(0);
    await expect(rows).toHaveCount(existing + 1);

    // Selecting it must RESUME that conversation — the silent-remount guard.
    await rows.first().click();
    await expect(page.locator(".message.user")).toContainText(marker, { timeout: 45_000 });
    await expect(page.locator(".error-message")).toHaveCount(0);
  });
});
