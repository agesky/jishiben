import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PROJECT_REPOSITORY } from './src/constants';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

/** 版本号以根目录 package.json 为唯一来源；Docker 构建会把该文件拷入镜像。
 *  极少数只读得到 web/package.json 的环境，退回子包版本，保证构建不会失败。 */
function readVersion(): string {
  const candidates = [new URL('../package.json', import.meta.url), new URL('./package.json', import.meta.url)];
  for (const file of candidates) {
    try {
      const pkg = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof pkg.version === 'string') return pkg.version;
    } catch {
      /* 换下一个候选 */
    }
  }
  return '0.0.0';
}

/** 构建对应的 Git commit：CI 注入优先，其次读本机 .git。取不到时留空，不影响构建。
 *  APP_COMMIT 来自 Dockerfile 的 build-arg；WORKERS_CI_COMMIT_SHA 由 Cloudflare Workers Builds 注入。 */
function readCommit(): string {
  const fromEnv =
    process.env.APP_COMMIT ||
    process.env.GITHUB_SHA ||
    process.env.WORKERS_CI_COMMIT_SHA ||
    '';
  if (fromEnv.trim()) return fromEnv.trim().slice(0, 7);
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return '';
  }
}

const buildInfo = {
  version: readVersion(),
  commit: readCommit(),
  buildTime: new Date().toISOString(),
  // 固定指向项目官方仓库；即便 fork 出去构建，也保持不变
  repository: PROJECT_REPOSITORY,
};

/** Workers Static Assets / Pages 的响应头配置文件。
 *  CSP 是 XSS 的最后一道防线：内联事件处理器与 javascript: 链接都执行不了；
 *  no-referrer 防止页面 URL（含附件令牌）经 Referer 外泄。 */
const SECURITY_HEADERS = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
`;

/** 把构建信息写成静态文件 /version.json：无需登录、无需打开页面，
 *  直接 curl 就能拿到线上版本，与 GitHub 仓库的最新 commit 对比。 */
function buildInfoPlugin(): Plugin {
  return {
    name: 'jishiben-build-info',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify(buildInfo, null, 2) + '\n',
      });
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: SECURITY_HEADERS,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), buildInfoPlugin()],
  define: { __BUILD_INFO__: JSON.stringify(buildInfo) },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
