/// <reference types="vite/client" />

/** 由 vite.config.ts 在构建时注入，值为 /version.json 的同源内容。 */
declare const __BUILD_INFO__: import('./types').BuildInfo;
