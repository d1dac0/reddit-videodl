// Finds the best video and sound streams of a Reddit video and merges them
// into one MP4 with ffmpeg.wasm (stream copy, no re-encoding).
import { FFmpeg } from './vendor/ffmpeg/index.js';

let ffmpegReady = null;

function loadFFmpeg() {
  ffmpegReady ??= (async () => {
    const ffmpeg = new FFmpeg();
    await ffmpeg.load({
      coreURL: new URL('./vendor/core/ffmpeg-core.js', import.meta.url).href,
      wasmURL: new URL('./vendor/core/ffmpeg-core.wasm', import.meta.url).href,
    });
    return ffmpeg;
  })().catch((err) => {
    ffmpegReady = null;
    throw err;
  });
  return ffmpegReady;
}

// Reads the DASH manifest and returns the highest-bitrate video and audio URLs.
export function pickStreams(manifestText, manifestUrl) {
  const xml = new DOMParser().parseFromString(manifestText, 'application/xml');
  const reps = [...xml.querySelectorAll('Representation')].map((rep) => {
    const set = rep.closest('AdaptationSet');
    const type =
      rep.getAttribute('mimeType') ||
      set?.getAttribute('mimeType') ||
      set?.getAttribute('contentType') ||
      '';
    const base = rep.querySelector('BaseURL')?.textContent.trim();
    return {
      audio: type.startsWith('audio'),
      bandwidth: Number(rep.getAttribute('bandwidth')) || 0,
      url: base ? new URL(base, manifestUrl).href : null,
    };
  });
  const best = (audio) =>
    reps
      .filter((r) => r.audio === audio && r.url)
      .sort((a, b) => b.bandwidth - a.bandwidth)[0]?.url || null;
  return { video: best(false), audio: best(true) };
}

async function fetchBytes(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress?.(got, total);
  }
  const out = new Uint8Array(got);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

// Older videos have no usable manifest: guess the usual sound file names.
async function guessAudio(videoUrl) {
  const base = videoUrl.split('?')[0].replace(/[^/]+$/, '');
  for (const name of ['DASH_AUDIO_128.mp4', 'DASH_AUDIO_64.mp4', 'DASH_audio.mp4', 'audio']) {
    try {
      return await fetchBytes(base + name);
    } catch {
      /* try the next name */
    }
  }
  return null;
}

export async function mergeBytes(video, audio) {
  const ffmpeg = await loadFFmpeg();
  try {
    await ffmpeg.writeFile('v.mp4', video);
    await ffmpeg.writeFile('a.mp4', audio);
    const code = await ffmpeg.exec([
      '-i', 'v.mp4',
      '-i', 'a.mp4',
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-c', 'copy',
      '-movflags', '+faststart',
      'out.mp4',
    ]);
    if (code !== 0) throw new Error(`ffmpeg exited with code ${code}`);
    return await ffmpeg.readFile('out.mp4');
  } finally {
    for (const f of ['v.mp4', 'a.mp4', 'out.mp4']) {
      await ffmpeg.deleteFile(f).catch(() => {});
    }
  }
}

// Returns a Blob holding the finished MP4.
export async function buildMp4({ dashUrl, fallbackUrl }, report = () => {}) {
  let streams = { video: null, audio: null };
  if (dashUrl) {
    try {
      const res = await fetch(dashUrl);
      if (res.ok) streams = pickStreams(await res.text(), dashUrl);
    } catch {
      /* fall back to the plain file below */
    }
  }
  const videoUrl = streams.video || fallbackUrl;
  if (!videoUrl) throw new Error('No video stream found');

  const pct = (label) => (got, total) =>
    report(total ? `${label} ${Math.floor((got / total) * 100)}%` : `${label} ${(got / 1048576).toFixed(1)} MB`);

  const video = await fetchBytes(videoUrl, pct('Video'));
  const audio = streams.audio
    ? await fetchBytes(streams.audio, pct('Sound'))
    : await guessAudio(videoUrl);

  if (!audio) return new Blob([video], { type: 'video/mp4' }); // silent video

  report('Merging…');
  const merged = await mergeBytes(video, audio);
  return new Blob([merged], { type: 'video/mp4' });
}
