import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { SECRET_KEY } from './config.js';

/** 使用恒定时间比较防止时序攻击 */
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** 校验客户端传来的密钥是否与服务端 SECRET_KEY 一致 */
export function isValidSecret(secret: unknown): boolean {
  return typeof secret === 'string' && secret.length > 0 && safeEqual(secret, SECRET_KEY);
}

/** Express 中间件：要求请求的 Authorization: Bearer <secret> 合法 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: '缺少访问密钥' });
    return;
  }
  const secret = header.slice('Bearer '.length).trim();
  if (!isValidSecret(secret)) {
    res.status(401).json({ error: 'INVALID_SECRET', message: '访问密钥不正确' });
    return;
  }
  next();
}
