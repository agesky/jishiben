import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** 项目根目录（server/dist 或 server/src 的上一级） */
export const ROOT_DIR = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

/** 单个上传文件大小上限，单位 MB（环境变量 MAX_FILE_SIZE，默认 20）。
 *  数值 <= 1024 视为 MB；更大的数值按「字节」解释，以兼容旧版以字节为单位的配置。 */
function parseMaxFileSize(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 20 * 1024 * 1024;
  return Math.floor(n <= 1024 ? n * 1024 * 1024 : n);
}

export const PORT = Number(process.env.PORT || 3001);
export const SECRET_KEY = process.env.SECRET_KEY || '';
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT_DIR, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const WEB_DIST = path.join(ROOT_DIR, 'web', 'dist');
export const MAX_FILE_SIZE = parseMaxFileSize(process.env.MAX_FILE_SIZE);

/** 与 Workers 版保持一致的占位值识别：照抄示例配置不能以公开口令上线。 */
function isPlaceholderSecret(value: string): boolean {
  const s = value.trim().toLowerCase();
  return /^(change[-_]?me|please[-_]?change[-_]?me|your[-_]?secret|replace[-_]?me)/.test(s);
}

if (!SECRET_KEY || isPlaceholderSecret(SECRET_KEY) || SECRET_KEY.length < 16) {
  console.error(
    '[config] SECRET_KEY 未设置、仍是示例占位值，或短于 16 个字符。' +
      '请用 openssl rand -hex 24 生成自己的长随机密钥，写入项目根目录的 .env 或通过环境变量提供。'
  );
  process.exit(1);
}
