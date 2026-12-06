"use client";

import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Eve chat - the Library (#915, #912 R2).
 *
 * Presentational only: the shell fetches and passes the artifacts in, so this renders without a session and
 * is testable on its own - the same split the sidebar uses.
 *
 * An empty Library says so explicitly. A blank pane reads as "broken", and a user who has never surfaced an
 * artifact would have no way to tell the difference.
 */

export interface LibraryArtifact {
  id: string;
  kind: "doc" | "image";
  title: string;
  mime: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ChatLibraryProps {
  artifacts: readonly LibraryArtifact[];
  loading: boolean;
  error: string | null;
  onOpen: (artifact: LibraryArtifact) => void;
}

export function ChatLibrary({ artifacts, loading, error, onOpen }: ChatLibraryProps) {
  return (
    <div className="chat-container chat-library">
      <header>
        <h1>Library</h1>
        <span className="status ready">{artifacts.length}</span>
      </header>

      {loading && <p className="library-empty">Loading artifacts&hellip;</p>}
      {error && (
        <p className="library-empty library-error" role="alert">
          {error}
        </p>
      )}
      {!loading && !error && artifacts.length === 0 && (
        <p className="library-empty">
          Nothing here yet. Documents and images an agent surfaces in a chat appear here.
        </p>
      )}

      <ul className="library-items">
        {artifacts.map((artifact) => (
          <li key={artifact.id}>
            <button type="button" className="library-item" onClick={() => onOpen(artifact)}>
              <span className="library-item-kind">{artifact.kind}</span>
              <span className="library-item-title">{artifact.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The opened artifact. Kept beside the list so both live in one component and the shell stays thin.
 * An image is shown from its SIGNED URL; a doc is rendered the way an assistant reply is.
 */
export function ArtifactViewer({
  artifact,
  onClose,
}: {
  artifact: LibraryArtifact;
  onClose: () => void;
}) {
  const [state, setState] = useState<{ url?: string; content?: string; error?: string }>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/chat/library/${artifact.id}/content`)
      .then(async (response) => {
        if (!response.ok) throw new Error("The artifact could not be opened.");
        return (await response.json()) as { url?: string; content?: string };
      })
      .then((body) => {
        if (!cancelled) setState(body);
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ error: error instanceof Error ? error.message : "Unknown error." });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artifact.id]);

  return (
    <div className="artifact-viewer">
      <div className="artifact-viewer-header">
        <h2>{artifact.title}</h2>
        <button type="button" className="artifact-close" onClick={onClose}>
          Close
        </button>
      </div>
      {loading && <p className="library-empty">Loading&hellip;</p>}
      {state.error && (
        <p className="library-error" role="alert">
          {state.error}
        </p>
      )}
      {state.url && <img className="artifact-image" src={state.url} alt={artifact.title} />}
      {state.content !== undefined && (
        <div className="artifact-doc">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{state.content}</ReactMarkdown>
        </div>
      )}
    </div>
  );
}
