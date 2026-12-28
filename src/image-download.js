import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export function publicAddress(address) {
    const ip = ipaddr.process(address);
    return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || ip.match(ipaddr.parse('2000::'), 3));
}

export function imageType(bytes) {
    if (bytes.length < 16) return;
    if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
    if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpeg';
    if (/^GIF8[79]a/.test(bytes.toString('latin1', 0, 6))) return 'gif';
    if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
    if (/^ftypavi[fs]/.test(bytes.toString('latin1', 4, 12))) return 'avif';
}

// Validate every hop and pin the connection to the checked address, including literal IPs.
// Do not inherit cookies, authentication, proxy agents or the user's referrer.
export async function downloadImage(source) {
    const signal = AbortSignal.timeout(20000);
    let url = new URL(source);
    for (let hop = 0; hop <= 4; hop++) {
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) throw Error('Unsupported address');
        const host = url.hostname.replace(/^\[|\]$/g, '');
        const address = isIP(host) ? host : (await dns.lookup(host)).address;
        if (!publicAddress(address)) throw Error('Private network address blocked');
        const client = url.protocol === 'https:' ? https : http;
        const response = await new Promise((resolve, reject) => {
            client.get(url, {
                signal, agent: false, family: isIP(address), autoSelectFamily: false,
                lookup: (_, options, done) => done(null, address, isIP(address)),
                headers: { Accept: 'image/*', 'User-Agent': 'Loreweaver/1.0' },
            }, resolve).on('error', reject);
        });
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
            response.destroy();
            url = new URL(response.headers.location, url);
            continue;
        }
        if (response.statusCode !== 200) {
            response.destroy();
            throw Error('HTTP ' + response.statusCode);
        }
        const chunks = [];
        let length = 0;
        for await (const chunk of response) {
            length += chunk.length;
            if (length > 32 * 1024 * 1024) throw Error('Image exceeds 32 MiB');
            chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        const type = imageType(bytes);
        if (!type) throw Error('Unsupported image format');
        return { bytes, type };
    }
    throw Error('Too many redirects');
}
