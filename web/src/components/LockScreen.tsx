import { useState } from 'react';
import { api, setSecret, clearSecret } from '../api';
import { PROJECT_REPOSITORY } from '../constants';

interface Props {
  onUnlock: (secret: string) => void;
}

/** 解锁页：输入私密密钥 */
export function LockScreen({ onUnlock }: Props) {
  const [secret, setSecretValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secret.trim()) return;
    setBusy(true);
    setError('');
    // 先用临时密钥验证
    setSecret(secret.trim());
    const ok = await api.verify().catch(() => false);
    setBusy(false);
    if (ok) {
      onUnlock(secret.trim());
    } else {
      clearSecret();
      setError('密钥不正确，请重试');
    }
  };

  return (
    <div className="lock-screen">
      <form className="lock-card" onSubmit={submit}>
        <img className="lock-logo lock-logo-img" src="/logo.svg" alt="" />
        <h1 className="lock-title">云便签</h1>
        <p className="lock-subtitle">你的私密云端记事本</p>
        <input
          className="lock-input"
          type="password"
          placeholder="输入访问密钥"
          value={secret}
          onChange={(e) => setSecretValue(e.target.value)}
          autoFocus
          autoComplete="current-password"
        />
        {error && <p className="lock-error">{error}</p>}
        <button className="lock-button" type="submit" disabled={busy}>
          {busy ? '验证中…' : '解锁'}
        </button>
        <p className="lock-hint">密钥由服务器管理员设置，仅你一人持有</p>
        <a
          className="project-link lock-project-link"
          href={PROJECT_REPOSITORY}
          target="_blank"
          rel="noopener noreferrer"
        >
          在 GitHub 上查看项目 ↗
        </a>
      </form>
    </div>
  );
}
