// src/core/domainlock.js — 域名锁：仅 localhost / pipygames.com 运行，其余加载完成后 3 秒跳站
// 配置唯一来源 config/domains.config.js（白名单 / 跳转地址 / 等待时长都在那里）。
import { DOMAINS } from "config/domains.config.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", ""]);

// 未授权域名下暂存的跳转请求；由 boot 在开屏完成后调用 startDomainRedirect() 才真正起表。
// 这样「3 秒」从「加载完成」开始算，而不是从脚本执行开始算：
// 后者在预载慢的设备上会让页面还没画完就被跳走，也不符合规格字面。
let pending = null;

function normalize(host) {
  return String(host || "").toLowerCase().replace(/^www\./, "");
}

export function isAllowedHost(host) {
  const h = normalize(host);
  if (LOCAL_HOSTS.has(h)) return true;
  const allowed = (DOMAINS.allowed || []).map(normalize);
  if (allowed.includes(h)) return true;
  if (DOMAINS.allowSubdomains) {
    return allowed.some((a) => a && h.endsWith("." + a));
  }
  return false;
}

/**
 * 判定域名，未授权时登记一次跳转（不阻断初始化、不弹框）。
 * @param {(delayMs:number)=>void} [onBlocked] 起表时的可见提示回调
 * @returns {boolean} 当前域名是否被放行
 */
export function enforceDomainLock(onBlocked) {
  let host = "";
  try { host = location.hostname; } catch (_) { host = ""; }

  // file:// 直开视作本地调试
  if (location.protocol === "file:" || isAllowedHost(host)) return true;

  const delay = Number(DOMAINS.delay) > 0 ? Number(DOMAINS.delay) : 3000;
  pending = { delay, onBlocked };
  return false;
}

/** boot 完成（开屏 100% / 资源就绪）后调用；启动失败路径同样要调用，避免白嫖。 */
export function startDomainRedirect() {
  if (!pending) return;
  const { delay, onBlocked } = pending;
  pending = null;
  if (onBlocked) onBlocked(delay);
  setTimeout(() => {
    location.replace(DOMAINS.redirect || "https://pipygames.com/");
  }, delay);
}
