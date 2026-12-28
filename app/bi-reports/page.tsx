"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "../auth-context";
import { hasPermission } from "../permissions";

const BUCKET = "bi-reports";
type FileRow = { folder: string; name: string; size: number };

// Storage keys cannot hold some characters, so [ ] become ( ).
const safe = (s: string) => s.replace(/\[/g, "(").replace(/\]/g, ")").replace(/[^\w .()&\-]/g, "_");
const kb = (n: number) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
const ext = (n: string) => (n.split(".").pop() || "").toLowerCase();

export default function BiReportsPage() {
  const { profile } = useAuth();
  const router = useRouter();
  const [folders, setFolders] = useState<string[]>([]);
  const [files, setFiles] = useState<Record<string, FileRow[]>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const isAdmin = profile?.role === "admin";

  useEffect(() => {
    if (profile && !hasPermission(profile, "bi-reports")) router.replace("/");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  async function loadFolders() {
    const { data, error } = await supabase.storage.from(BUCKET).list("", { limit: 500, sortBy: { column: "name", order: "asc" } });
    if (error) { setErr(error.message); return; }
    setFolders((data || []).filter((x) => !x.id).map((x) => x.name));
  }
  async function loadFiles(folder: string) {
    if (files[folder]) return files[folder];
    const { data, error } = await supabase.storage.from(BUCKET).list(folder, { limit: 1000, sortBy: { column: "name", order: "asc" } });
    if (error) { setErr(error.message); return []; }
    const rows = (data || []).filter((x) => x.id).map((x) => ({
      folder, name: x.name, size: Number((x.metadata as { size?: number } | null)?.size || 0),
    }));
    setFiles((f) => ({ ...f, [folder]: rows }));
    return rows;
  }
  useEffect(() => { loadFolders(); }, []);

  // Searching needs every folder, so load them all once.
  useEffect(() => {
    if (q.trim().length < 2) return;
    folders.forEach((f) => { loadFiles(f); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, folders]);

  async function download(r: FileRow) {
    const { data, error } = await supabase.storage.from(BUCKET)
      .createSignedUrl(`${r.folder}/${r.name}`, 300, { download: r.name });
    if (error || !data) { setErr(error?.message || "Could not open"); return; }
    window.location.href = data.signedUrl;
  }

  async function upload(list: FileList | null) {
    if (!list || list.length === 0) return;
    setBusy(true); setErr(""); setMsg("");
    let done = 0, bad = 0;
    for (const f of Array.from(list)) {
      const rel = ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).split("/");
      // Drop the top folder ("BI Reports") so folders sit at the root.
      const parts = rel.length > 1 ? rel.slice(1) : rel;
      if (parts.length < 2) { bad++; continue; }
      const path = parts.map(safe).join("/");
      const { error } = await supabase.storage.from(BUCKET).upload(path, f, { upsert: true });
      if (error) { bad++; setErr(error.message); } else done++;
      setMsg(`Uploaded ${done} of ${list.length}`);
    }
    setMsg(`Done: ${done} uploaded${bad ? `, ${bad} skipped` : ""}`);
    setFiles({});
    await loadFolders();
    setBusy(false);
  }

  const term = q.trim().toLowerCase();
  const hits: FileRow[] = term.length >= 2
    ? Object.values(files).flat().filter((r) => r.name.toLowerCase().includes(term) || r.folder.toLowerCase().includes(term))
    : [];

  return (
    <div className="mx-auto max-w-4xl p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">BI Reports</h1>
          <p className="text-sm text-gray-500">Report samples from the old system. Open a folder and download.</p>
        </div>
        {isAdmin && (
          <div>
            <input ref={pick} type="file" className="hidden" multiple
              {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
              onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
            <button disabled={busy} onClick={() => pick.current?.click()}
              className="rounded bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-50">
              {busy ? "Uploading..." : "Upload folder"}
            </button>
          </div>
        )}
      </div>

      <input className="mb-3 w-full rounded border p-2" placeholder="Search report name"
        value={q} onChange={(e) => setQ(e.target.value)} />
      {msg && <p className="mb-2 text-sm text-green-700">{msg}</p>}
      {err && <p className="mb-2 text-sm text-red-600">{err}</p>}

      {term.length >= 2 ? (
        <ul className="divide-y rounded border">
          {hits.length === 0 && <li className="p-3 text-sm text-gray-500">Nothing found.</li>}
          {hits.map((r) => (
            <li key={r.folder + r.name} className="flex items-center justify-between gap-2 p-2 text-sm">
              <span><span className="text-gray-400">{r.folder} / </span>{r.name}</span>
              <button onClick={() => download(r)} className="rounded border px-2 py-1 text-blue-700">Download</button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="space-y-2">
          {folders.length === 0 && <p className="text-sm text-gray-500">No reports yet.</p>}
          {folders.map((f) => (
            <div key={f} className="rounded border">
              <button className="flex w-full items-center justify-between p-3 text-left font-medium"
                onClick={async () => { const o = open === f ? null : f; setOpen(o); if (o) await loadFiles(f); }}>
                <span>{f}</span>
                <span className="text-xs text-gray-400">{files[f] ? files[f].length + " files" : ""} {open === f ? "▲" : "▼"}</span>
              </button>
              {open === f && (
                <ul className="divide-y border-t">
                  {(files[f] || []).map((r) => (
                    <li key={r.name} className="flex items-center justify-between gap-2 p-2 text-sm">
                      <span className="min-w-0 break-words">
                        <span className="mr-2 rounded bg-gray-100 px-1 text-xs uppercase">{ext(r.name)}</span>{r.name}
                        <span className="ml-2 text-xs text-gray-400">{kb(r.size)}</span>
                      </span>
                      <button onClick={() => download(r)} className="shrink-0 rounded border px-2 py-1 text-blue-700">Download</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
