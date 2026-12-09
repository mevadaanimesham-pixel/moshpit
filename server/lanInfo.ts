import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { LanNetworkInfo } from '../shared/protocol.js';
import { resolveYtDlpCommand } from './youtube.js';

const execFileAsync = promisify(execFile);

async function checkBinary(cmd: string, args: string[]): Promise<boolean> {
  try {
    await execFileAsync(cmd, args, { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export function getLanUrls(port: number): LanNetworkInfo['urls'] {
  const interfaces = os.networkInterfaces();
  const urls: LanNetworkInfo['urls'] = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push({
          interfaceName: name,
          ip: addr.address,
          url: `http://${addr.address}:${port}`,
        });
      }
    }
  }

  // Prefer Wi-Fi / Ethernet over virtual adapters (WSL, Hyper-V, VirtualBox)
  urls.sort((a, b) => {
    const score = (n: string, ip: string): number => {
      const lower = n.toLowerCase();
      if (lower.includes('wi-fi') || lower.includes('wifi') || lower.includes('wlan')) return 0;
      if (lower.includes('ethernet') || lower.includes('eth')) return 1;
      if (ip.startsWith('192.168.')) return 2;
      if (ip.startsWith('10.')) return 3;
      return 4;
    };
    return score(a.interfaceName, a.ip) - score(b.interfaceName, b.ip);
  });

  return urls;
}

export async function getLanNetworkInfo(port: number): Promise<LanNetworkInfo> {
  const urls = getLanUrls(port);
  const [ytDlpCmd, ffmpegAvailable] = await Promise.all([
    resolveYtDlpCommand(),
    checkBinary('ffmpeg', ['-version']),
  ]);

  return {
    port,
    urls,
    primaryUrl: urls[0]?.url ?? `http://localhost:${port}`,
    ytDlpAvailable: ytDlpCmd !== null,
    ffmpegAvailable,
  };
}
