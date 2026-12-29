// Scroll-scrubbed film: every frame is decoded once and cached, then drawn straight from the cache.
// Based on skill/assets/scrub.js. Added for these pages:
//   - film.at(clip, x) hands out the frame, for pages that place or key the picture themselves
//   - few frames in flight while decoding, so phones do not run out of memory
//   - a frame that is not ready yet keeps the last one on screen instead of jumping to a still
//   - two frames are blended only while scrolling: at rest the picture settles on one sharp frame
//   - browsers without WebCodecs (iOS before 16.4) record the frames from a playing <video>
//   - mp4box.js is served from vendor/, not from another site
//
//   const film = createFilm({ clips: ['assets/clip-1.mp4', 'assets/clip-2.mp4'] });
//   const fr = film.at(1, .5);          // halfway through the second clip, or null if nothing is ready
//                                       // film.at(1, .5, false) never blends: for clips that play by the clock
//   if (fr) paint(cx, fr, x, y, w, h);  // draws frame fr.a, with the next one (fr.b) blended in by fr.f
//   film.clips[0].ready                 // true once the first clip is fully decoded
const MP4BOX = new URL('vendor/mp4box.all.min.js', import.meta.url).href;

const WORKER = `importScripts('${MP4BOX}');
const FLIGHT = 6;                                  // frames being decoded or compressed at one time
onmessage = async ({ data: { id, url, maxW } }) => {
  let dec;
  try {
    const res = await fetch(url); if (!res.ok) throw Error(res.status + ' ' + url);
    const buf = await res.arrayBuffer(); buf.fileStart = 0;
    const file = MP4Box.createFile(); let track, samples = [], failed;
    file.onError = e => failed = e;
    file.onReady = info => { track = info.videoTracks[0]; file.setExtractionOptions(track.id, null, { nbSamples: 100000 }); file.start(); };
    file.onSamples = (_, __, s) => samples.push(...s);
    file.appendBuffer(buf); file.flush();
    if (failed || !track) throw Error(failed || 'no video track');

    const k = Math.min(1, maxW / track.video.width), w = Math.round(track.video.width * k), h = Math.round(track.video.height * k);
    const cv = new OffscreenCanvas(w, h), cx = cv.getContext('2d', { alpha: false });
    const box = file.getTrackById(track.id).mdia.minf.stbl.stsd.entries.map(e => e.avcC || e.hvcC || e.vpcC || e.av1C).find(Boolean);
    const ds = new DataStream(undefined, 0, DataStream.BIG_ENDIAN); box.write(ds);
    const config = { codec: track.codec, codedWidth: track.video.width, codedHeight: track.video.height, description: new Uint8Array(ds.buffer, 8) };
    if (!(await VideoDecoder.isConfigSupported(config)).supported) throw Error('codec not supported: ' + track.codec);
    postMessage({ id, count: samples.length });

    let n = 0, busy = 0, wake = () => {}; const jobs = [];
    dec = new VideoDecoder({
      output: f => { cx.drawImage(f, 0, 0, w, h); f.close(); const i = n++; busy++;
        jobs.push(cv.convertToBlob({ type: 'image/jpeg', quality: .9 }).then(blob => { busy--; postMessage({ id, i, blob }); wake(); })); },
      error: e => { failed = e; wake(); } });
    dec.configure(config);
    for (const x of samples) {
      while (!failed && busy + dec.decodeQueueSize >= FLIGHT) await new Promise(r => { wake = r; setTimeout(r, 8); });
      if (failed) break;
      dec.decode(new EncodedVideoChunk({ type: x.is_sync ? 'key' : 'delta', timestamp: 1e6 * x.cts / x.timescale, duration: 1e6 * x.duration / x.timescale, data: x.data }));
    }
    if (!failed) await dec.flush();
    await Promise.all(jobs);
    if (failed) throw failed;
    dec.close();
    postMessage({ id, done: n });
  } catch (e) { try { dec?.close(); } catch {} postMessage({ id, error: String(e) }); }
};`;

/** Draws a frame from film.at() into a rectangle. */
export function paint(cx, { a, b, f }, x, y, w, h, alpha = 1) {
  cx.globalAlpha = alpha; cx.drawImage(a, x, y, w, h);
  if (b) { cx.globalAlpha = alpha * f; cx.drawImage(b, x, y, w, h); }
  cx.globalAlpha = 1;
}

export function createFilm({ clips, fps = 24 }) {
  const phone = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 820;
  const maxW = phone ? 1280 : 1920, KEEP = phone ? 24 : 40, AHEAD = 6;
  const clip = clips.map(() => ({ blobs: [], count: 0, ready: false, error: null, how: null }));
  const bmp = new Map(), loading = new Set(), keyOf = (k, i) => k * 1e5 + i;
  let near = 0, last = 0, dir = 1, held = null, moved = 0;
  const film = { clips: clip, at, stats: { asked: 0, exact: 0 } };

  // ---- decoding, one clip after the other
  const abs = u => new URL(u, location.href).href;
  let worker = null, settle = null;
  if ('VideoDecoder' in window && 'OffscreenCanvas' in window) {
    try {
      worker = new Worker(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })));
      worker.onmessage = ({ data: d }) => { const c = clip[d.id];
        if (d.count) c.count = d.count;
        if (d.blob) c.blobs[d.i] = d.blob;
        if (d.done) { c.count = d.done; settle(true); }
        if (d.error) { c.error = d.error; settle(false); } };
      worker.onerror = e => { e.preventDefault(); settle?.(false); };
    } catch { worker = null; }
  }
  const decode = id => new Promise(r => { settle = r; worker.postMessage({ id, url: abs(clips[id]), maxW }); });
  (async () => {
    for (let id = 0; id < clips.length; id++) {
      const c = clip[id];
      if (worker && await decode(id)) c.how = 'webcodecs';
      else { c.blobs = []; c.count = 0; if (await record(abs(clips[id]), c).catch(e => { c.error = String(e); return false; })) c.how = 'video'; }
      c.ready = !!c.how;
      if (!c.ready) console.warn('film: showing stills for clip', id + 1, c.error);
    }
    worker?.terminate();
  })();

  // No WebCodecs: play the clip once, muted and out of sight, and keep every frame that comes by.
  async function record(url, c) {
    const v = document.createElement('video');
    if (!v.requestVideoFrameCallback) throw Error('no way to read video frames');
    v.muted = v.defaultMuted = v.playsInline = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none';
    const src = URL.createObjectURL(await (await fetch(url)).blob());
    document.body.append(v);
    try {
      await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(Error('video cannot play')); v.src = src; v.load(); });
      const k = Math.min(1, maxW / v.videoWidth), cv = document.createElement('canvas'); cv.width = v.videoWidth * k; cv.height = v.videoHeight * k;
      const cx = cv.getContext('2d', { alpha: false }), jobs = [], total = Math.round(v.duration * fps), got = [];
      const grab = time => { const i = Math.min(total - 1, Math.max(0, Math.round(time * fps))); if (got[i]) return; got[i] = true;
        cx.drawImage(v, 0, 0, cv.width, cv.height); jobs.push(new Promise(r => cv.toBlob(b => { got[i] = b; r(); }, 'image/jpeg', .9))); };
      await new Promise((ok, no) => {
        const step = (_, m) => { grab(m.mediaTime); if (!v.ended) v.requestVideoFrameCallback(step); };
        v.requestVideoFrameCallback(step); v.onended = ok; v.play().catch(no); setTimeout(() => no(Error('video did not finish')), v.duration * 4000 + 4000);
      });
      await Promise.all(jobs);
      const some = got.filter(Boolean).length; if (some < total * .3) throw Error('only ' + some + ' of ' + total + ' frames');
      let prev = got.find(Boolean); for (let i = 0; i < total; i++) c.blobs[i] = prev = got[i] || prev;   // skipped frames repeat the one before
      c.count = total; return true;
    } finally { v.removeAttribute('src'); v.load(); v.remove(); URL.revokeObjectURL(src); }
  }

  // ---- cache of ready-to-draw pictures around the current position
  function get(k, i) {
    const key = keyOf(k, i), b = bmp.get(key); if (b) return b;
    const blob = clip[k].blobs[i];
    if (blob && !loading.has(key)) { loading.add(key);
      createImageBitmap(blob).then(b => { bmp.set(key, b); trim(); }, () => {}).finally(() => loading.delete(key)); }
    return null;
  }
  const pos = key => { const k = Math.floor(key / 1e5); return k * 1000 + key % 1e5; };
  function trim() {
    if (bmp.size <= KEEP) return;
    [...bmp.keys()].filter(k => bmp.get(k) !== held?.a && bmp.get(k) !== held?.b).sort((x, y) => Math.abs(pos(y) - near) - Math.abs(pos(x) - near))
      .slice(0, bmp.size - KEEP).forEach(k => { bmp.get(k).close(); bmp.delete(k); });
  }

  /** Frame at x (0 = first frame, 1 = last) of a clip. fr.key changes only when the picture does. */
  function at(k, x, blend = true) {
    const c = clip[k]; if (!c.count) return null;
    const p = Math.min(1, Math.max(0, x)) * (c.count - 1); let i = blend ? Math.floor(p) : Math.round(p), f = blend ? p - i : 0;
    const now = performance.now();
    const here = k * 1000 + p; if (Math.abs(here - last) > 1e-4) { dir = here > last ? 1 : -1; moved = now; } last = here; near = here;
    const rest = Math.min(1, Math.max(0, (now - moved - 80) / 160)); f += (Math.round(f) - f) * rest;        // standing still: slide onto the nearer frame
    if (f === 1) { i++; f = 0; }
    if (!c.blobs[i]) { while (i > 0 && !c.blobs[i]) i--; f = 0; if (!c.blobs[i]) return null; }    // still decoding: newest frame so far
    let a = get(k, i), from = i;
    for (let n = 1; n <= AHEAD; n++) { const j = i + n * dir; if (j >= 0 && j < c.count) get(k, j); }
    film.stats.asked++; if (a) film.stats.exact++;
    for (let n = 1; !a && n < 14; n++) for (const j of [i - n, i + n]) if (!a && j >= 0 && (a = bmp.get(keyOf(k, j)))) { from = j; f = 0; }
    if (!a) return held && held.clip === k ? held : null;                                           // keep what is on screen
    const b = f > .01 && i + 1 < c.count ? get(k, i + 1) : null;
    return held = { a, b, f: b ? f : 0, clip: k, w: a.width, h: a.height, key: k + ':' + from + ':' + (b ? f.toFixed(3) : 0) };
  }
  return film;
}
