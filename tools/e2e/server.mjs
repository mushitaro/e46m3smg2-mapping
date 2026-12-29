/**
 * What the app talks to in a test: the built site, a made-up definition at /xdf/, and the app's own API.
 *
 * The API is the real one: the handlers in functions/api, on a database made by the real migrations. Two
 * things are stand-ins, and the tests say nothing about them: the owner gate (here `signedIn` decides
 * who is asking; functions/_middleware.ts is not run) and D1 (node:sqlite in its shape).
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Where the operator's machine has filled in which definition files the app accepts, the made-up ones
 * stand in for them in what is served. Everywhere else the list is empty and nothing is replaced.
 */
function withMadeUpEditions(root, script, xdf) {
    const list = join(root, 'src/lib/material/editions.json');
    if (!existsSync(list)) return script;
    const made = ['partial-24k', 'full-512k'].map((v) => createHash('sha256').update(xdf(v)).digest('hex'));
    return JSON.parse(readFileSync(list, 'utf8')).reduce((text, hash, i) => text.replaceAll(hash, made[i % 2]), script);
}

const TYPES = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain',
};

function database(root) {
    const db = new DatabaseSync(':memory:');
    const dir = join(root, 'migrations');
    for (const f of readdirSync(dir).filter((n) => /^\d{4}_.*\.sql$/.test(n)).sort()) db.exec(readFileSync(join(dir, f), 'utf8'));
    const prepare = (raw) => ({
        bind(...list) {
            // node:sqlite binds a list only to bare `?`; the handlers number theirs.
            const numbered = /\?\d/.test(raw);
            const statement = db.prepare(numbered ? raw.replace(/\?(\d+)/g, '$$p$1') : raw);
            const values = numbered ? [Object.fromEntries(list.map((x, i) => [`p${i + 1}`, x]))] : list;
            return {
                all: async () => ({ results: statement.all(...values), meta: { changes: 0 } }),
                first: async () => statement.get(...values) ?? null,
                run: async () => {
                    if (/\bRETURNING\b/i.test(raw)) {
                        const results = statement.all(...values);
                        return { results, meta: { changes: results.length } };
                    }
                    return { results: [], meta: { changes: Number(statement.run(...values).changes) } };
                },
            };
        },
    });
    return { db, d1: { prepare: (sql) => ({ ...prepare(sql), all: () => prepare(sql).bind().all(), run: () => prepare(sql).bind().run() }) } };
}

export async function serve({ root, site, xdf, port }) {
    const api = {
        extractions: await import('../../functions/api/extractions/index.ts'),
        extraction: await import('../../functions/api/extractions/[id].ts'),
        diagnostics: await import('../../functions/api/diagnostics/index.ts'),
        diagnostic: await import('../../functions/api/diagnostics/[id].ts'),
    };
    const state = { signedIn: false, requests: [], ...database(root) };

    async function answer(request, url) {
        if (url.pathname === '/_gate/status') {
            return Response.json(state.signedIn ? { state: 'active', account_label: '#TEST' } : { state: 'expired' });
        }
        const definition = /^\/xdf\/Siemens_SMG_II_510_(24K|512K)\.xdf$/.exec(url.pathname);
        if (definition) return state.signedIn === false && site.variant === 'preview'
            ? new Response('sign in', { status: 401 })
            : new Response(xdf(definition[1] === '24K' ? 'partial-24k' : 'full-512k'));
        const [, kind, id] = /^\/api\/(extraction|diagnostic)s(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
        if (!kind) return null;
        const handlers = api[id ? kind : `${kind}s`];
        const method = request.method[0] + request.method.slice(1).toLowerCase();
        const handler = handlers[`onRequest${method}`];
        if (!handler) return new Response(null, { status: 405 });
        const data = state.signedIn ? { owner: { id: 'test-owner', label: '#TEST' } } : {};
        return handler({ request, env: { RUNS_DB: state.d1 }, data, params: { id } });
    }

    const server = createServer(async (req, res) => {
        try {
            const url = new URL(req.url, `http://localhost:${port}`);
            if (/^\/(api|xdf|factory|_gate)\//.test(url.pathname)) state.requests.push(`${req.method} ${url.pathname}`);
            const chunks = [];
            for await (const c of req) chunks.push(c);
            const request = new Request(url, {
                method: req.method, headers: { 'content-type': req.headers['content-type'] ?? '', 'user-agent': req.headers['user-agent'] ?? '' },
                ...(chunks.length && { body: Buffer.concat(chunks) }),
            });
            const response = await answer(request, url);
            if (response) {
                res.writeHead(response.status, Object.fromEntries(response.headers));
                res.end(Buffer.from(await response.arrayBuffer()));
                return;
            }
            // Never the operator's own files, which a build on their machine carries.
            let file = /^\/(factory|xdf)\//.test(url.pathname) ? '' : join(site.dir, normalize(decodeURIComponent(url.pathname)));
            if (file && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
            if (file && !existsSync(file) && existsSync(`${file}.html`)) file += '.html';
            if (!file || !existsSync(file)) { res.writeHead(404); res.end(); return; }
            res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
            res.end(file.endsWith('.js') ? withMadeUpEditions(root, readFileSync(file, 'utf8'), xdf) : readFileSync(file));
        } catch (error) {
            console.error(error);
            res.writeHead(500);
            res.end();
        }
    });
    await new Promise((done) => { server.listen(port, done); });
    return { state, close: () => server.close() };
}
