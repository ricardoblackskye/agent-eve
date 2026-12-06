// @vitest-environment jsdom
/**
 * #915 - the Library view and the artifact viewer.
 *
 * The empty state is the case worth pinning: a blank pane reads as "broken", so a user who has never
 * surfaced an artifact must be told the difference.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtifactViewer, ChatLibrary, type LibraryArtifact } from "../../app/chat-library";

const ARTIFACT: LibraryArtifact = {
  id: "art_1",
  kind: "image",
  title: "A diagram",
  mime: "image/png",
  sizeBytes: 3,
  createdAt: "2026-12-06T10:00:00.000Z",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("#915 the Library list", () => {
  it("shows an explicit empty state rather than a blank pane", () => {
    render(<ChatLibrary artifacts={[]} loading={false} error={null} onOpen={() => {}} />);
    expect(screen.getByText(/Nothing here yet/)).toBeTruthy();
  });

  it("lists what it is given and reports a click", () => {
    const onOpen = vi.fn();
    render(<ChatLibrary artifacts={[ARTIFACT]} loading={false} error={null} onOpen={onOpen} />);
    fireEvent.click(screen.getByText("A diagram"));
    expect(onOpen).toHaveBeenCalledWith(ARTIFACT);
  });

  it("shows the error instead of the list", () => {
    render(<ChatLibrary artifacts={[]} loading={false} error="The Library is unavailable." onOpen={() => {}} />);
    expect(screen.getByRole("alert").textContent).toContain("unavailable");
  });
});

describe("#915 the artifact viewer", () => {
  it("renders an image from its signed url", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ url: "memory://artifacts/a.png" }) })));
    const { container } = render(<ArtifactViewer artifact={ARTIFACT} onClose={() => {}} />);
    await waitFor(() => expect(container.querySelector("img.artifact-image")).toBeTruthy());
  });

  it("renders a doc's markdown", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ content: "# Hi" }) })));
    render(<ArtifactViewer artifact={{ ...ARTIFACT, kind: "doc", mime: "text/markdown" }} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
  });

  it("shows an error when the content cannot be fetched", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    render(<ArtifactViewer artifact={ARTIFACT} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  });

  it("closes when asked", () => {
    const onClose = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ url: "memory://x" }) })));
    render(<ArtifactViewer artifact={ARTIFACT} onClose={onClose} />);
    fireEvent.click(screen.getByText("Close"));
    expect(onClose).toHaveBeenCalled();
  });
});
