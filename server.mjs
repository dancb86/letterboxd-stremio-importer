import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { parseDiaryCsv, findMovie, getMovieById } from './diary.mjs';
import {
    createStremioLink, awaitStremioLink, getStremioUser, markMoviesWatched,
} from './stremio.mjs';

const assets = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
    ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
    ['/style.css', ['style.css', 'text/css; charset=utf-8']],
]);

const state = {
    items: [],
    diary: { phase: 'idle', total: 0, done: 0, rowCount: 0, message: '' },
    account: { phase: 'idle', link: '', name: '', email: '', message: '' },
    application: emptyApplication(),
};
let authKey;
let correctionInProgress = false;
let origin;

function emptyApplication() {
    return { phase: 'idle', marked: 0, alreadyWatched: 0, failures: [], message: '', done: 0, total: 0 };
}

function sendJson(response, status, value) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(value));
}

async function readText(request, limit) {
    if (Number(request.headers['content-length']) > limit) {
        throw new Error('The file exceeds the 16 MB limit.');
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of request) {
        length += chunk.length;
        if (length > limit) throw new Error('The file exceeds the 16 MB limit.');
        chunks.push(chunk);
    }
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    } catch {
        throw new Error('Select the original diary.csv file, encoded as UTF-8.');
    }
}

function setMatch(item, { meta, reason = '', reasonCode }) {
    item.meta = meta;
    item.reason = reason;
    item.reasonCode = reasonCode;
}

async function matchDiary() {
    const pending = state.items.values();
    let failed = 0;
    async function worker() {
        for (const item of pending) {
            try {
                setMatch(item, await findMovie(item));
            } catch (error) {
                setMatch(item, { meta: null, reason: error.message || 'Could not search Cinemeta.' });
                failed += 1;
            }
            state.diary.done += 1;
        }
    }
    await Promise.all([worker(), worker(), worker()]);
    state.diary.phase = 'ready';
    if (failed) {
        const searches = failed === 1 ? 'search' : 'searches';
        state.diary.message = `${failed} Cinemeta ${searches} failed. Upload the CSV again to retry or enter the IMDb IDs during review.`;
    }
}

async function linkAccount() {
    try {
        const { code, link } = await createStremioLink();
        state.account.link = link;
        state.account.message = 'Open the Stremio website to link your account.';
        const key = await awaitStremioLink(code);
        const { name, email, id } = await getStremioUser(key);
        authKey = key;
        state.account = { phase: 'ready', link: '', name: name || (email ? '' : id), email, message: '' };
    } catch (error) {
        state.account = { phase: 'error', link: '', name: '', email: '', message: error.message };
    }
}

async function applyWatched(movies) {
    try {
        const result = await markMoviesWatched(authKey, movies, {
            onProgress({ processed, marked, alreadyWatched }) {
                Object.assign(state.application, { done: processed, marked, alreadyWatched });
            },
        });
        Object.assign(state.application, result, { phase: 'ready', done: movies.length });
    } catch (error) {
        state.application.phase = 'error';
        state.application.message = error.message || 'The import stopped early. Try again to check the remaining movies.';
    }
}

function projectState() {
    return {
        ...state,
        items: state.items.map(({ meta, ...item }) => ({
            ...item,
            meta: meta && { id: meta.id, name: meta.name, releaseInfo: meta.releaseInfo || meta.year },
        })),
    };
}

async function route(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const expectedHost = new URL(origin).host;
    if (request.headers.host !== expectedHost) return sendJson(response, 403, { error: 'Invalid local address.' });
    const asset = request.method === 'GET' && assets.get(request.url);
    if (asset) {
        const [filename, mime] = asset;
        const contents = await readFile(new URL(filename, import.meta.url));
        response.writeHead(200, { 'Content-Type': mime });
        return response.end(contents);
    }
    if (request.headers['x-stremio-import'] !== '1' || (request.method === 'POST' && request.headers.origin !== origin)) {
        return sendJson(response, 403, { error: 'Open the local importer page to continue.' });
    }
    if (request.method === 'GET' && request.url === '/state') return sendJson(response, 200, projectState());
    if (request.method !== 'POST') return sendJson(response, 404, { error: 'Page not found.' });

    if (request.url === '/diary') {
        if (state.diary.phase === 'working' || state.application.phase === 'working' || correctionInProgress) {
            throw new Error('Wait for the current operation to finish.');
        }
        const csv = await readText(request, 16 * 1024 * 1024);
        if (state.diary.phase === 'working' || state.application.phase === 'working' || correctionInProgress) {
            throw new Error('Wait for the current operation to finish.');
        }
        const { entries, rowCount } = parseDiaryCsv(csv);
        state.items = entries.map((entry, index) => ({ index, ...entry, meta: null, reason: '' }));
        state.diary = { phase: 'working', total: entries.length, done: 0, rowCount, message: '' };
        state.application = emptyApplication();
        void matchDiary();
    } else if (request.url === '/link') {
        if (state.account.phase === 'working' || state.application.phase === 'working') {
            throw new Error('Wait for the current operation to finish.');
        }
        authKey = undefined;
        state.account = { phase: 'working', link: '', name: '', email: '', message: 'Requesting a Stremio sign-in link…' };
        state.application = emptyApplication();
        void linkAccount();
    } else if (request.url === '/correct') {
        const { index, imdbId } = JSON.parse(await readText(request, 4096));
        if (state.diary.phase !== 'ready' || state.application.phase === 'working' || correctionInProgress) {
            throw new Error('Wait for the current operation to finish.');
        }
        const item = Number.isSafeInteger(index) && state.items[index];
        if (!item) throw new Error('Select a movie from your diary.');
        correctionInProgress = true;
        try {
            const meta = await getMovieById(imdbId);
            if (!meta) throw new Error('Cinemeta could not find a movie with that IMDb ID.');
            setMatch(item, { meta });
        } finally {
            correctionInProgress = false;
        }
    } else if (request.url === '/apply') {
        if (!authKey || state.account.phase !== 'ready' || state.diary.phase !== 'ready' || state.application.phase === 'working' || correctionInProgress) {
            throw new Error('Finish reviewing your movies and link your Stremio account to continue.');
        }
        const movies = [...new Map(state.items.filter(item => item.meta).map(({ meta }) => [meta.id, meta])).values()];
        if (!movies.length) throw new Error('Match at least one movie to continue.');
        state.application = { ...emptyApplication(), phase: 'working', total: movies.length };
        void applyWatched(movies);
    } else {
        return sendJson(response, 404, { error: 'Page not found.' });
    }
    return sendJson(response, 200, { ok: true });
}

export const server = createServer((request, response) => {
    route(request, response).catch(error => {
        if (!response.headersSent) sendJson(response, 400, { error: error.message || 'The importer encountered an error.' });
        else response.end();
    });
});

server.listen(0, '127.0.0.1', () => {
    origin = `http://127.0.0.1:${server.address().port}`;
    console.log(`Importer running at ${origin}`);
    console.log('Keep this window open while you use the importer. Close it to stop.');
    if (process.platform === 'win32' && !process.argv.includes('--no-open')) {
        const chrome = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
            .filter(Boolean)
            .map(directory => join(directory, 'Google', 'Chrome', 'Application', 'chrome.exe'))
            .find(filename => existsSync(filename));
        const command = chrome ?? 'rundll32.exe';
        const args = chrome ? [origin] : ['url.dll,FileProtocolHandler', origin];
        const browser = spawn(command, args, {
            detached: true, stdio: 'ignore', windowsHide: true,
        });
        browser.on('error', () => console.log('Open the address above in your browser.'));
        browser.unref();
    }
});
