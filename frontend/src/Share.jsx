import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router';
import { Download, FileIcon } from 'lucide-react';
import { publicApi, formatBytes, errorMessage } from './api';

export default function Share() {
  const { token } = useParams();
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    publicApi.get(`/${token}`)
      .then((r) => setFile(r.data))
      .catch((e) => setError(errorMessage(e)));
  }, [token]);

  async function download() {
    setBusy(true);
    try {
      const { data } = await publicApi.get(`/${token}/download`);
      window.location.assign(data.url);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-3xl font-bold">CloudVault</h1>
      <p className="mb-8 mt-1 text-slate-600">Shared file</p>
      {error && (
        <div className="rounded-lg bg-white p-6 shadow-sm">
          <p role="alert" className="text-red-700">{error}</p>
          <Link to="/" className="link mt-4 inline-block">Go to CloudVault</Link>
        </div>
      )}
      {!error && !file && <p>Loading…</p>}
      {file && (
        <div className="rounded-xl bg-white p-6 shadow-sm">
          <div className="flex items-center gap-3">
            <FileIcon className="shrink-0 text-[#0f5e6e]" size={28} />
            <div className="min-w-0">
              <p className="truncate font-bold">{file.name}</p>
              <p className="text-sm text-slate-600">
                {formatBytes(file.size)} · Expires {new Date(file.expiresAt).toLocaleString()}
              </p>
            </div>
          </div>
          <button className="btn mt-6 flex w-full items-center justify-center gap-2" disabled={busy} onClick={download}>
            <Download size={18} />
            {busy ? 'Preparing download…' : 'Download file'}
          </button>
        </div>
      )}
    </main>
  );
}
