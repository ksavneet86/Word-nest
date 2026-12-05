"use client";

import { useState } from "react";
import { Check, ClipboardPaste, Copy, Loader2, X } from "lucide-react";
import { Btn } from "@/components/ui/Btn";
import { useClipboard } from "@/lib/clipboard-context";
import type { FolderNode, LibraryNode, SectionTree } from "@/lib/types";
import type { SectionKey } from "@/lib/constants";
import type { TreeSelection } from "@/components/LibraryPicker";

const folderWordCount = (f: FolderNode) => Object.values(f.lists).reduce((n, l) => n + l.words.length, 0);
const libraryWordCount = (l: LibraryNode) => Object.values(l.folders).reduce((n, f) => n + folderWordCount(f), 0);
const plural = (n: number) => `${n} word${n === 1 ? "" : "s"}`;

/**
 * Copy & paste for libraries, folders and lists — works across learners (the copy lives in the
 * app-level clipboard). Pasting always makes a fresh copy and never touches the original.
 */
export function CopyPasteBar({
  tree,
  selection,
  onSelect,
  learnerId,
  learnerName,
  sectionKey,
  color,
  refetch,
}: {
  tree: SectionTree;
  selection: TreeSelection;
  onSelect: (value: TreeSelection) => void;
  learnerId: string;
  learnerName: string;
  sectionKey: SectionKey;
  color: string;
  refetch: () => Promise<void> | void;
}) {
  const { clip, setClip } = useClipboard();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const libNode = selection.library ? tree[selection.library] : undefined;
  const folderNode = libNode && selection.folder ? libNode.folders[selection.folder] : undefined;
  const listNode = folderNode && selection.list ? folderNode.lists[selection.list] : undefined;

  const copyItem = (kind: "library" | "folder" | "list") => {
    setMessage(null);
    if (kind === "library" && libNode) {
      setClip({ kind, id: libNode.id, name: selection.library, fromLearnerName: learnerName, wordCount: libraryWordCount(libNode) });
    } else if (kind === "folder" && folderNode) {
      setClip({ kind, id: folderNode.id, name: selection.folder, fromLearnerName: learnerName, wordCount: folderWordCount(folderNode) });
    } else if (kind === "list" && listNode) {
      setClip({ kind, id: listNode.id, name: selection.list, fromLearnerName: learnerName, wordCount: listNode.words.length });
    }
  };

  // Where would a paste land right now?
  const destination = !clip
    ? null
    : clip.kind === "list"
      ? folderNode && libNode
        ? { label: `${selection.library} › ${selection.folder}`, hint: "" }
        : { label: "", hint: "Pick the destination library and folder above (use the + boxes to create them), then press Paste." }
      : clip.kind === "folder"
        ? libNode
          ? { label: selection.library, hint: "" }
          : { label: "", hint: "Pick the destination library above (use the + box to create one), then press Paste." }
        : { label: `${learnerName}'s library list`, hint: "" };

  const paste = async () => {
    if (!clip || !destination?.label || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      let url: string;
      let body: Record<string, unknown>;
      if (clip.kind === "list" && folderNode) {
        url = `/api/tree/list/${clip.id}/transfer`;
        body = { targetFolderId: folderNode.id, mode: "copy" };
      } else if (clip.kind === "folder" && libNode) {
        url = `/api/tree/folder/${clip.id}/transfer`;
        body = { targetLibraryId: libNode.id, mode: "copy" };
      } else {
        url = `/api/tree/library/${clip.id}/transfer`;
        body = { targetLearnerId: learnerId, targetSection: sectionKey, mode: "copy" };
      }
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't paste — please try again.");

      const created = (data.list ?? data.folder ?? data.library) as { name: string };
      await refetch();
      if (clip.kind === "list") onSelect({ ...selection, list: created.name });
      else if (clip.kind === "folder") onSelect({ library: selection.library, folder: created.name, list: "" });
      else onSelect({ library: created.name, folder: "", list: "" });
      setMessage({ ok: true, text: `Pasted “${created.name}” — ${plural(data.wordCount ?? 0)} copied.` });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Couldn't paste — please try again." });
    } finally {
      setBusy(false);
    }
  };

  const hasSelection = !!(libNode || folderNode || listNode);

  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1">
        <Copy size={13} /> Copy &amp; paste — works between learners
      </p>

      {hasSelection ? (
        <div className="flex gap-2 flex-wrap">
          {listNode && (
            <Btn variant="soft" color={color} onClick={() => copyItem("list")}>
              <Copy size={14} /> Copy list “{selection.list}”
            </Btn>
          )}
          {folderNode && (
            <Btn variant="soft" color={color} onClick={() => copyItem("folder")}>
              <Copy size={14} /> Copy folder “{selection.folder}”
            </Btn>
          )}
          {libNode && (
            <Btn variant="soft" color={color} onClick={() => copyItem("library")}>
              <Copy size={14} /> Copy library “{selection.library}”
            </Btn>
          )}
        </div>
      ) : (
        !clip && <p className="text-xs text-slate-400">Tap a library, folder or list above, then press Copy. Switch learner and press Paste to make a copy there.</p>
      )}

      {clip && (
        <div className="rounded-2xl p-3 space-y-2" style={{ backgroundColor: `${color}0d`, border: `1px solid ${color}33` }}>
          <p className="text-sm text-slate-600">
            <span className="font-bold text-slate-700">Copied {clip.kind} “{clip.name}”</span> ({plural(clip.wordCount)}) from {clip.fromLearnerName}
          </p>
          {destination?.hint && <p className="text-xs text-amber-600">{destination.hint}</p>}
          <div className="flex items-center gap-2 flex-wrap">
            <Btn color={color} onClick={paste} disabled={busy || !destination?.label}>
              {busy ? <Loader2 className="animate-spin" size={15} /> : <ClipboardPaste size={15} />}
              {destination?.label ? `Paste into ${destination.label}` : "Paste"}
            </Btn>
            <button
              onClick={() => { setClip(null); setMessage(null); }}
              disabled={busy}
              className="text-xs font-bold text-slate-400 flex items-center gap-1 px-2 min-h-[40px]"
            >
              <X size={13} /> Clear
            </button>
          </div>
          <p className="text-[11px] text-slate-400">The original stays exactly where it is — pasting makes a separate copy with fresh progress.</p>
        </div>
      )}

      {message && (
        <p className={`text-sm flex items-center gap-1.5 ${message.ok ? "text-green-600" : "text-red-500"}`}>
          {message.ok && <Check size={15} />} {message.text}
        </p>
      )}
    </div>
  );
}
