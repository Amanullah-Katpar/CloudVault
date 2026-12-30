import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Download, Folder, FolderPlus, Link2, Pencil, Trash2, X } from 'lucide-react';
import { useAuth } from './auth';
import { api, formatBytes, errorMessage } from './api';

export default function Files() {
  const { logout } = useAuth();
  const [folderId, setFolderId] = useState('root');
  const [trail, setTrail] = useState([{ id: 'root', name: 'My files' }]);
  const [folders, setFolders] = useState([]);
  const [files, setFiles] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [usage, setUsage] = useState({ used: 0, quota: 1073741824 });
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [uploads, setUploads] = useState({});
  const [shareModal, setShareModal] = useState(null);
  const picker = useRef();

  async function load(next, targetFolder = folderId) {
    try {
      const [filesRes, foldersRes, usageRes] = await Promise.all([
        api.get('/files', { params: { cursor: next, folderId: targetFolder } }),
        next ? Promise.resolve(null) : api.get('/folders', { params: { parentId: targetFolder } }),
        next ? Promise.resolve(null) : api.get('/files/usage'),
      ]);
      setFiles((old) => (next ? [...old, ...filesRes.data.files] : filesRes.data.files));
      setCursor(filesRes.data.cursor);
      if (foldersRes) setFolders(foldersRes.data.folders);
      if (usageRes) setUsage(usageRes.data);
    } catch (e) { setError(errorMessage(e)); }
  }

  useEffect(() => { load(undefined, folderId); }, [folderId]);

  const openFolder = (f) => {
    setError('');
    setNotice('');
    setTrail((t) => [...t, { id: f.id, name: f.name }]);
    setFolderId(f.id);
  };

  const jumpTo = (idx) => {
    const next = trail.slice(0, idx + 1);
    setTrail(next);
    setFolderId(next[next.length - 1].id);
  };

  async function upload(file) {
    const key = crypto.randomUUID();
    const abort = new AbortController();
    const show = (percent) => setUploads((u) => ({ ...u, [key]: { name: file.name, percent, abort } }));
    let id;
    try {
      show(0);
      const type = file.type || 'application/octet-stream';
      const { data } = await api.post('/files', { name: file.name, size: file.size, type, folderId });
      id = data.id;
      const form = new FormData();
      Object.entries(data.upload.fields).forEach(([k, val]) => form.append(k, val));
      form.append('file', file);
      await axios.post(data.upload.url, form, {
        signal: abort.signal,
        onUploadProgress: (p) => show(Math.round((p.progress || 0) * 100)),
      });
      await api.post(`/files/${id}/complete`);
      await load();
    } catch (e) {
      if (id) await api.delete(`/files/${id}`).catch(() => {});
      if (!axios.isCancel(e)) setError(`${file.name}: ${errorMessage(e)}`);
    } finally {
      setUploads(({ [key]: done, ...rest }) => rest);
    }
  }

  const addAll = (list) => { setError(''); setNotice(''); [...list].forEach(upload); };
  const attempt = async (fn) => { setError(''); setNotice(''); try { await fn(); } catch (e) { setError(errorMessage(e)); } };

  const createFolder = () => attempt(async () => {
    const name = window.prompt('Folder name')?.trim();
    if (name) { await api.post('/folders', { name, parentId: folderId }); await load(); }
  });

  const renameFolder = (f) => attempt(async () => {
    const name = window.prompt('New folder name', f.name)?.trim();
    if (name) { await api.patch(`/folders/${f.id}`, { name }); await load(); }
  });

  const deleteFolder = (f) => attempt(async () => {
    if (window.confirm(`Delete empty folder "${f.name}"?`)) { await api.delete(`/folders/${f.id}`); await load(); }
  });

  const download = (f) => attempt(async () => {
    window.location.assign((await api.get(`/files/${f.id}/download`)).data.url);
  });

  const rename = (f) => attempt(async () => {
    const name = window.prompt('New name', f.name)?.trim();
    if (name) { await api.patch(`/files/${f.id}`, { name }); await load(); }
  });

  const remove = (f) => attempt(async () => {
    if (window.confirm(`Permanently delete ${f.name}?`)) { await api.delete(`/files/${f.id}`); await load(); }
  });

  const openShare = (f) => attempt(async () => {
    const { data } = await api.get(`/files/${f.id}/shares`);
    setShareModal({ file: f, shares: data.shares });
  });

  const createShare = (f) => attempt(async () => {
    const { data } = await api.post(`/files/${f.id}/share`, { expiresInHours: 24 });
    const url = `${window.location.origin}/s/${data.token}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    setNotice(`Share link copied: ${url}`);
    const res = await api.get(`/files/${f.id}/shares`);
    setShareModal({ file: f, shares: res.data.shares });
  });

  const revokeShare = (token) => attempt(async () => {
    await api.delete(`/files/shares/${token}`);
    const res = await api.get(`/files/${shareModal.file.id}/shares`);
    setShareModal({ file: shareModal.file, shares: res.data.shares });
  });

  const q = query.toLowerCase();
  const shownFolders = folders.filter((f) => f.name.toLowerCase().includes(q));
  const shownFiles = files.filter((f) => f.name.toLowerCase().includes(q));
  const pct = Math.min(100, Math.round((usage.used / Math.max(1, usage.quota)) * 100));

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <header className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">CloudVault</h1>
          <p className="text-sm text-slate-600">
            {formatBytes(usage.used)} of {formatBytes(usage.quota)} used ({pct}%)
          </p>
        </div>
        <button className="link" onClick={logout}>Sign out</button>
      </header>

      <div className="mb-6 h-2 w-full overflow-hidden rounded-full bg-slate-300">
        <div className="h-full bg-[#0f5e6e] transition-all" style={{ width: `${pct}%` }} />
      </div>

      <nav className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 text-sm">
          {trail.map((item, idx) => (
            <span key={item.id} className="flex items-center gap-1">
              {idx > 0 && <span className="text-slate-400">/</span>}
              <button
                className={idx === trail.length - 1 ? 'font-bold' : 'link'}
                onClick={() => jumpTo(idx)}
              >
                {item.name}
              </button>
            </span>
          ))}
        </div>
        <button className="btn flex items-center gap-1.5 text-sm" onClick={createFolder}>
          <FolderPlus size={16} /> New folder
        </button>
      </nav>

      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); addAll(e.dataTransfer.files); }}
        className="rounded-xl border-2 border-dashed border-[#0f5e6e] bg-white/60 p-8 text-center"
      >
        <p className="mb-3">Drop files here to upload</p>
        <button className="btn" onClick={() => picker.current.click()}>Choose files</button>
        <input ref={picker} type="file" multiple hidden onChange={(e) => { addAll(e.target.files); e.target.value = ''; }} />
      </div>

      {Object.entries(uploads).map(([k, u]) => (
        <div key={k} className="mt-3 flex items-center gap-3">
          <span className="flex-1 truncate">{u.name}</span>
          <progress max="100" value={u.percent} />
          <button className="link" onClick={() => u.abort.abort()}>Cancel</button>
        </div>
      ))}

      {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
      {notice && <p role="status" className="mt-3 text-[#0f5e6e] break-all">{notice}</p>}

      <input className="mt-6" placeholder="Search current folder" value={query} onChange={(e) => setQuery(e.target.value)} />

      <ul className="mt-3 divide-y divide-slate-300 rounded-lg bg-white shadow-sm">
        {shownFolders.map((f) => (
          <li key={f.id} className="flex items-center gap-3 px-3 py-3">
            <button className="flex min-w-0 flex-1 items-center gap-2 text-left font-bold text-[#0f5e6e] cursor-pointer" onClick={() => openFolder(f)}>
              <Folder size={18} className="shrink-0" />
              <span className="truncate">{f.name}</span>
            </button>
            <button aria-label={`Rename folder ${f.name}`} onClick={() => renameFolder(f)}><Pencil size={18} /></button>
            <button aria-label={`Delete folder ${f.name}`} onClick={() => deleteFolder(f)}><Trash2 size={18} /></button>
          </li>
        ))}
        {shownFiles.map((f) => (
          <li key={f.id} className="flex items-center gap-3 px-3 py-3">
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            <span className="text-sm text-slate-600">{formatBytes(f.size)}</span>
            <button aria-label={`Share ${f.name}`} title="Share" onClick={() => openShare(f)}><Link2 size={18} /></button>
            <button aria-label={`Download ${f.name}`} title="Download" onClick={() => download(f)}><Download size={18} /></button>
            <button aria-label={`Rename ${f.name}`} title="Rename" onClick={() => rename(f)}><Pencil size={18} /></button>
            <button aria-label={`Delete ${f.name}`} title="Delete" onClick={() => remove(f)}><Trash2 size={18} /></button>
          </li>
        ))}
      </ul>

      {!shownFolders.length && !shownFiles.length && (
        <p className="mt-3 text-slate-600">{query ? 'No matching items.' : 'This folder is empty. Upload a file or create a folder above.'}</p>
      )}
      {cursor && <button className="link mt-3" onClick={() => load(cursor)}>Load more</button>}

      {shareModal && (
        <div className="fixed inset-0 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-lg">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="truncate text-lg font-bold">Share "{shareModal.file.name}"</h2>
              <button aria-label="Close" onClick={() => setShareModal(null)}><X size={20} /></button>
            </div>
            <button className="btn w-full" onClick={() => createShare(shareModal.file)}>
              Create 24-hour public link
            </button>
            {shareModal.shares.length > 0 && (
              <ul className="mt-4 divide-y divide-slate-200">
                {shareModal.shares.map((s) => {
                  const link = `${window.location.origin}/s/${s.token}`;
                  return (
                    <li key={s.token} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <a href={link} target="_blank" rel="noreferrer" className="link truncate">{link}</a>
                      <button className="text-red-700 underline shrink-0 cursor-pointer" onClick={() => revokeShare(s.token)}>Revoke</button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
