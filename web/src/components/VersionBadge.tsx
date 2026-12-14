import { useEffect, useState } from 'react';
import type { BuildInfo } from '../types';
import { PROJECT_REPOSITORY } from '../constants';

/** 顶部栏版本标识：优先读取部署产物 /version.json（no-store），
 *  避免浏览器缓存旧 JS 导致显示的版本不是当前线上版本。 */
export function VersionBadge() {
  const [info, setInfo] = useState<BuildInfo>(__BUILD_INFO__);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch('/version.json', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('no version.json'))))
      .then((data: BuildInfo) => {
        if (alive && data?.version) setInfo(data);
      })
      .catch(() => {
        /* 取不到就用构建时注入的值 */
      });
    return () => {
      alive = false;
    };
  }, []);

  const label = info.commit ? `v${info.version} · ${info.commit}` : `v${info.version}`;
  const detail = [
    `版本 v${info.version}`,
    info.commit ? `commit ${info.commit}` : '',
    `构建于 ${new Date(info.buildTime).toLocaleString()}`,
    `仓库 ${PROJECT_REPOSITORY}`,
  ]
    .filter(Boolean)
    .join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(detail);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* 剪贴板不可用时忽略 */
    }
  };

  return (
    <button className="version-badge" title={`${detail}\n\n点击复制版本信息`} onClick={copy}>
      {copied ? '已复制' : label}
    </button>
  );
}
