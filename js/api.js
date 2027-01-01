// All network calls
import { WORKER_URL } from './config.js';
import { getPlayerId } from './storage.js';

export class ApiError extends Error {
  constructor(code, status, message) {
    super(message);
    this.code = code;
    this.status = status; // 0 means the server was not reached
  }
}

const unreachable = () =>
  new ApiError('offline', 0, 'Couldn’t reach the mine. Check your connection.');

async function attempt(path, body) {
  let response;
  let data;
  try {
    response = await fetch(WORKER_URL + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'X-Player-Id': getPlayerId(),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(6000),
    });
    data = await response.json();
  } catch {
    throw unreachable();
  }
  if (!response.ok) throw new ApiError(data.error, response.status, data.message);
  return data;
}

// One retry. Safe because the server ignores repeats of every call.
async function request(path, body) {
  try {
    return await attempt(path, body);
  } catch (err) {
    if (err.status && err.status < 500) throw err;
    await new Promise((resolve) => setTimeout(resolve, 400));
    return attempt(path, body);
  }
}

export const getToday = () => request('/api/today');
export const getQuestion = (date) => request('/api/question', { date });
export const sendAnswer = (date, index, answer, final) =>
  request('/api/answer', { date, index, answer, final });