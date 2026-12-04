import { setTimeout as delay } from 'node:timers/promises';

const API_ORIGIN = 'https://api.strem.io';
const LINK_ORIGIN = 'https://link.stremio.com';
const LINK_TIMEOUT_MS = 180_000;
const REQUEST_TIMEOUT_MS = 15_000;
const BATCH_SIZE = 30;
const IMDB_MOVIE_ID = /^tt\d{7,12}$/;
const LINK_CODE = /^[a-z\d-]{3,48}$/i;
const API_ACTIONS = {
  getUser: 'the account lookup',
  datastoreGet: 'the request to read your library',
  datastorePut: 'the request to update your library',
};

class StremioError extends Error {
  constructor(message, status = null) {
    super(message);
    this.status = status;
  }
}

function parseUrl(value) {
  return typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
}

async function requestJson(url, { body, signal } = {}) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response;
  try {
    response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined
        ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: requestSignal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new StremioError(`Stremio returned HTTP ${response.status}.`, response.status);
    }
    return await response.json();
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof StremioError) throw error;
    if (timeout.aborted) throw new StremioError('Stremio took too long to respond.');
    throw new StremioError('Could not get a valid response from Stremio.');
  }
}

function apiResult(data, action) {
  if (!data || !Object.hasOwn(data, 'result') || data.error) {
    const code = Number.isSafeInteger(data?.error?.code) ? ` (code ${data.error.code})` : '';
    throw new StremioError(`Stremio rejected ${action}${code}.`);
  }
  return data.result;
}

async function postApi(path, authKey, body, signal) {
  if (typeof authKey !== 'string' || !authKey.trim()) {
    throw new StremioError('Link a Stremio account before continuing.');
  }
  const data = await requestJson(`${API_ORIGIN}/api/${path}`, { body: { authKey, ...body }, signal });
  return apiResult(data, API_ACTIONS[path]);
}

export async function createStremioLink({ signal } = {}) {
  const data = await requestJson(`${LINK_ORIGIN}/api/v2/create?type=Create`, { signal });
  const result = apiResult(data, 'the request to link your account');
  const link = parseUrl(result?.link);
  if (!result || typeof result.code !== 'string' || !LINK_CODE.test(result.code)
    || !link || link.protocol !== 'https:' || link.username || link.password || link.port
    || !['stremio.com', 'www.stremio.com', 'link.stremio.com'].includes(link.hostname)) {
    throw new StremioError('Stremio returned an invalid sign-in link.');
  }
  return { code: result.code, link: link.href };
}

export async function awaitStremioLink(code, { signal } = {}) {
  if (typeof code !== 'string' || !LINK_CODE.test(code)) {
    throw new StremioError('The Stremio sign-in code is invalid.');
  }
  const url = new URL('/api/v2/read', LINK_ORIGIN);
  url.search = new URLSearchParams({ type: 'Read', code });
  const timeout = AbortSignal.timeout(LINK_TIMEOUT_MS);
  const pollSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  try {
    while (!pollSignal.aborted) {
      try {
        const data = await requestJson(url, { signal: pollSignal });
        if (typeof data?.result?.authKey === 'string' && data.result.authKey.trim()) {
          return data.result.authKey;
        }
      } catch (error) {
        pollSignal.throwIfAborted();
        if (error.status && error.status < 500 && ![400, 404, 429].includes(error.status)) {
          throw error;
        }
      }
      await delay(2_500, undefined, { signal: pollSignal });
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (!timeout.aborted) throw error;
  }
  signal?.throwIfAborted();
  throw new StremioError('The Stremio sign-in link expired. Request a new link.');
}

export async function getStremioUser(authKey, { signal } = {}) {
  const user = await postApi('getUser', authKey, { type: 'GetUser' }, signal);
  if (typeof user?._id !== 'string' || !user._id) {
    throw new StremioError('Stremio could not identify the linked account.');
  }
  return {
    id: user._id,
    email: typeof user.email === 'string' ? user.email : null,
    name: [user.displayName, user.name].find(value => typeof value === 'string' && value.trim()) ?? null,
  };
}

function checkedMovies(movies) {
  if (!Array.isArray(movies)) throw new TypeError('The movie list is invalid.');
  const byId = new Map();
  for (const movie of movies) {
    if (typeof movie?.id !== 'string' || !IMDB_MOVIE_ID.test(movie.id)
      || typeof movie.name !== 'string' || !movie.name.trim()
      || (movie.type !== undefined && movie.type !== 'movie')) {
      throw new TypeError('The list contains a movie without a valid Stremio ID.');
    }
    byId.set(movie.id, movie);
  }
  return [...byId.values()];
}

function* batches(values) {
  for (let index = 0; index < values.length; index += BATCH_SIZE) {
    yield values.slice(index, index + BATCH_SIZE);
  }
}

async function readLibraryItems(authKey, movies, signal) {
  const ids = movies.map(movie => movie.id);
  const result = await postApi('datastoreGet', authKey, { collection: 'libraryItem', ids, all: false }, signal);
  if (!Array.isArray(result)) throw new StremioError('Stremio returned an unexpected response for your library.');

  const items = new Map();
  const requested = new Set(ids);
  for (const item of result) {
    if (!requested.has(item?._id) || item.type !== 'movie' || items.has(item._id)
      || !Number.isSafeInteger(item.state?.timesWatched) || item.state.timesWatched < 0) {
      throw new StremioError('Stremio returned an unexpected movie record.');
    }
    items.set(item._id, item);
  }
  return items;
}

function isWatched(item) {
  return (item?.state.timesWatched ?? 0) > 0;
}

function buildWatchedItem(movie, existing, now) {
  if (existing) {
    return {
      ...existing,
      _mtime: now,
      state: { ...existing.state, lastWatched: now, timesWatched: 1 },
    };
  }

  const poster = parseUrl(movie.poster);
  const hints = movie.behaviorHints;
  return {
    _id: movie.id,
    name: movie.name,
    type: 'movie',
    poster: poster && ['https:', 'http:'].includes(poster.protocol) && !poster.username && !poster.password
      ? poster.href : null,
    posterShape: ['landscape', 'square'].includes(movie.posterShape) ? movie.posterShape : 'poster',
    // The Stremio mark-as-watched action creates this kind of item for unsaved films.
    removed: true,
    temp: true,
    _ctime: now,
    _mtime: now,
    state: {
      lastWatched: now,
      timeWatched: 0,
      timeOffset: 0,
      overallTimeWatched: 0,
      timesWatched: 1,
      flaggedWatched: 0,
      duration: 0,
      video_id: null,
      watched: null,
      noNotif: false,
    },
    behaviorHints: {
      defaultVideoId: typeof hints?.defaultVideoId === 'string' ? hints.defaultVideoId : null,
      featuredVideoId: typeof hints?.featuredVideoId === 'string' ? hints.featuredVideoId : null,
      hasScheduledVideos: hints?.hasScheduledVideos === true,
    },
  };
}

function addFailures(report, movies, message) {
  for (const { id, name } of movies) report.failures.push({ id, name, message });
}

async function writeAndVerify(authKey, pending, current, signal) {
  const now = new Date().toISOString();
  const changes = pending.map(movie => buildWatchedItem(movie, current.get(movie.id), now));
  let writeError = null;
  try {
    const result = await postApi('datastorePut', authKey, { collection: 'libraryItem', changes }, signal);
    if (result?.success !== true) throw new StremioError('Stremio did not confirm the update request.');
  } catch (error) {
    signal?.throwIfAborted();
    writeError = error;
  }

  // A failed request may already have reached the server. Check before reporting its outcome.
  let verified = new Set();
  let readError = null;
  for (const wait of [0, 900]) {
    if (wait) await delay(wait, undefined, { signal });
    try {
      const items = await readLibraryItems(authKey, pending, signal);
      verified = new Set(pending.filter(movie => isWatched(items.get(movie.id))).map(movie => movie.id));
      readError = null;
      if (verified.size === pending.length) break;
    } catch (error) {
      signal?.throwIfAborted();
      readError = error;
    }
  }
  return { verified, writeError, readError };
}

export async function markMoviesWatched(authKey, movies, { signal, onProgress } = {}) {
  const unique = checkedMovies(movies);
  const report = { marked: 0, alreadyWatched: 0, failures: [] };
  let stop = false;
  let processed = 0;

  for (const batch of batches(unique)) {
    signal?.throwIfAborted();
    if (stop) {
      addFailures(report, batch, 'Skipped after a problem communicating with Stremio.');
    } else {
      let current;
      try {
        current = await readLibraryItems(authKey, batch, signal);
      } catch (error) {
        signal?.throwIfAborted();
        addFailures(report, batch, `The update did not start. ${error.message}`);
        stop = true;
      }

      if (current) {
        const pending = batch.filter(movie => !isWatched(current.get(movie.id)));
        report.alreadyWatched += batch.length - pending.length;
        if (pending.length) {
          const { verified, writeError, readError } = await writeAndVerify(authKey, pending, current, signal);
          report.marked += verified.size;
          const unconfirmed = pending.filter(movie => !verified.has(movie.id));
          if (unconfirmed.length) {
            const reason = readError ?? writeError;
            const detail = reason ? ` ${reason.message}` : '';
            addFailures(report, unconfirmed, `Could not verify that Stremio marked this movie as watched.${detail}`);
            stop = true;
          }
        }
      }
    }
    processed += batch.length;
    onProgress?.({ processed, total: unique.length, marked: report.marked,
      alreadyWatched: report.alreadyWatched, failures: report.failures.length });
  }
  return report;
}
