import { useState } from 'react';
import { useAuth, actions } from './auth';

const modes = {
  login: { title: 'Sign in', fields: ['email', 'password'] },
  register: { title: 'Create account', fields: ['email', 'password'] },
  verify: { title: 'Verify email', fields: ['email', 'code'] },
  forgot: { title: 'Send reset code', fields: ['email'] },
  reset: { title: 'Set new password', fields: ['email', 'code', 'password'] },
};

export default function Login() {
  const { login } = useAuth();
  const [mode, setMode] = useState('login');
  const [v, setV] = useState({ email: '', password: '', code: '' });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const go = (m, note = '') => { setMode(m); setMsg(note); };

  async function submit(e) {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      if (mode === 'login') await login(v.email, v.password);
      if (mode === 'register') { await actions.register(v.email, v.password); go('verify', 'Check your email for a code.'); }
      if (mode === 'verify') { await actions.verify(v.email, v.code); go('login', 'Email verified. You can sign in.'); }
      if (mode === 'forgot') { await actions.forgot(v.email); go('reset', 'Check your email for a code.'); }
      if (mode === 'reset') { await actions.reset(v.email, v.code, v.password); go('login', 'Password changed.'); }
    } catch (err) {
      if (err.code === 'UserNotConfirmedException') go('verify', 'Verify your email first.');
      else setMsg(err.message);
    } finally { setBusy(false); }
  }

  return (
    <main className="mx-auto max-w-sm px-4 py-16">
      <h1 className="text-4xl font-bold">CloudVault</h1>
      <p className="mb-8 mt-1">Your files, private until you say otherwise.</p>
      <form onSubmit={submit} className="space-y-3">
        {modes[mode].fields.map((f) => (
          <label key={f} className="block capitalize">{f}
            <input type={f === 'code' ? 'text' : f} required value={v[f]} onChange={(e) => setV({ ...v, [f]: e.target.value })} />
          </label>
        ))}
        {msg && <p role="status">{msg}</p>}
        <button className="btn w-full" disabled={busy}>{modes[mode].title}</button>
      </form>
      <div className="mt-4 flex gap-4">
        {['login', 'register', 'forgot'].filter((m) => m !== mode).map((m) => (
          <button key={m} className="link" onClick={() => go(m)}>{m === 'forgot' ? 'Forgot password' : modes[m].title}</button>
        ))}
      </div>
    </main>
  );
}
