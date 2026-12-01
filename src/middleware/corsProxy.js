import fetch from 'node-fetch';
import { forwardFetchResponse } from '../util.js';

/**
 * Resolve the proxied URL from a request mounted at /proxy. Express strips the
 * mount path from req.url, leaving e.g. '/https://example.com/a'. The former
 * '/proxy/:url(*)' route decoded the capture for us, so decode it explicitly.
 * @param {import('express').Request} req Express request object
 * @returns {string|null} Target URL, or null when the path cannot be decoded
 */
function decodeProxyUrl(req) {
    const pathname = req.url.split('?')[0].replace(/^\//, '');
    try {
        return decodeURIComponent(pathname);
    } catch {
        return null;
    }
}

/**
 * Middleware to proxy requests to a different domain
 * @param {import('express').Request} req Express request object
 * @param {import('express').Response} res Express response object
 */
export default async function corsProxyMiddleware(req, res) {
    const url = decodeProxyUrl(req);
    if (!url) {
        return res.status(400).send('Malformed proxy URL');
    }

    // Disallow circular requests
    const serverUrl = req.protocol + '://' + req.get('host');
    if (url.startsWith(serverUrl)) {
        return res.status(400).send('Circular requests are not allowed');
    }

    try {
        const headers = JSON.parse(JSON.stringify(req.headers));
        const headersToRemove = [
            'x-csrf-token', 'host', 'referer', 'origin', 'cookie',
            'x-forwarded-for', 'x-forwarded-protocol', 'x-forwarded-proto',
            'x-forwarded-host', 'x-real-ip', 'sec-fetch-mode',
            'sec-fetch-site', 'sec-fetch-dest',
        ];

        headersToRemove.forEach(header => delete headers[header]);

        const bodyMethods = ['POST', 'PUT', 'PATCH'];

        const response = await fetch(url, {
            method: req.method,
            headers: headers,
            body: bodyMethods.includes(req.method) ? JSON.stringify(req.body) : undefined,
        });

        // Copy over relevant response params to the proxy response
        await forwardFetchResponse(response, res);
    } catch (error) {
        console.error('Error in CORS proxy middleware:', error);
        if (!res.headersSent) {
            return res.sendStatus(500);
        }
        return res.end();
    }
}
