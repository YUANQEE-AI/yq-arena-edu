/**
 * 元企科技官方发布 Ed25519 验签公钥（只读内嵌于商业版校内服务端）
 * - 商业版客户端/校内服务端仅持有此公钥用于校验 .yqlic.json / .yqpack.json / .yqupd.json
 * - 对应的 Ed25519 私钥仅保存在厂商离线环境 vendor-secrets/vendor_ed25519_private.pem（严禁打包分发）
 * - 可通过 bun run tools:keygen 重新轮换生成发布密钥对
 */
export const EMBEDDED_VENDOR_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAVObfVyNJSpqUUVI6UY5GYYkbWYUF8fODTR0IVVRb0zc=
-----END PUBLIC KEY-----
`;
