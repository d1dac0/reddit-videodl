// Adds a Download button on top of every Reddit video player and works out
// the best source for the video when the button is clicked.
(() => {
  const PLAYER_SEL = 'shreddit-player-2, shreddit-player';
  const LABEL = '⬇ Download';
  const buttons = new Map(); // player element -> button
  const jobs = new Map(); // jobId -> { btn, fallback }
  let floating = null;

  // ---------- helpers ----------

  function cleanName(title) {
    const name = (title || 'reddit-video')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100)
      .replace(/[. ]+$/, '');
    return (name || 'reddit-video') + '.mp4';
  }

  function setStatus(btn, text, busy) {
    btn.textContent = text;
    btn.disabled = !!busy;
  }

  function resetLater(btn) {
    setTimeout(() => setStatus(btn, LABEL, false), 4000);
  }

  // Reddit ships ready-made MP4s (video + sound) in this attribute.
  function packagedSource(player) {
    const el = player?.hasAttribute('packaged-media-json')
      ? player
      : player?.querySelector('[packaged-media-json]') ||
        player?.closest('shreddit-post')?.querySelector('[packaged-media-json]');
    if (!el) return null;
    try {
      const data = JSON.parse(el.getAttribute('packaged-media-json'));
      const list = (data?.playbackMp4s?.permutations || [])
        .map((p) => ({
          url: p?.source?.url,
          height: p?.source?.dimensions?.height || 0,
          width: p?.source?.dimensions?.width || 0,
        }))
        .filter((p) => p.url);
      list.sort((a, b) => b.height * b.width - a.height * a.width);
      return list[0] || null;
    } catch {
      return null;
    }
  }

  function permalinkFor(player) {
    const post = player?.closest('shreddit-post');
    const link = post?.getAttribute('permalink');
    if (link) return link;
    const m = location.pathname.match(/^\/(r|user|u)\/[^/]+\/comments\/[^/]+(\/[^/]*)?/);
    return m ? m[0] : null;
  }

  function titleFor(player, post) {
    return (
      post?.title ||
      player?.closest('shreddit-post')?.getAttribute('post-title') ||
      document.title.replace(/ : r\/.*$| - Reddit$/i, '')
    );
  }

  // The post's JSON has the original (highest quality) streams.
  async function postInfo(permalink) {
    if (!permalink) return null;
    try {
      const url = permalink.replace(/\/?$/, '/') + '.json?raw_json=1';
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) return null;
      const json = await res.json();
      const post = json?.[0]?.data?.children?.[0]?.data;
      if (!post) return null;
      const video =
        post.secure_media?.reddit_video ||
        post.media?.reddit_video ||
        post.crosspost_parent_list?.[0]?.secure_media?.reddit_video ||
        post.crosspost_parent_list?.[0]?.media?.reddit_video ||
        null;
      return { title: post.title, video };
    } catch {
      return null;
    }
  }

  function send(msg) {
    return chrome.runtime.sendMessage(msg);
  }

  async function directDownload(btn, url, filename, note) {
    const res = await send({ type: 'rvd-direct', url, filename });
    if (res?.ok) setStatus(btn, note || '✓ Saved', false);
    else setStatus(btn, '✗ Download failed', false);
    resetLater(btn);
  }

  // ---------- main flow ----------

  async function download(player, btn) {
    setStatus(btn, 'Finding video…', true);
    try {
      const packaged = packagedSource(player);
      const info = await postInfo(permalinkFor(player));
      const video = info?.video;
      const filename = cleanName(titleFor(player, info));

      if (!packaged && !video) {
        setStatus(btn, '✗ No Reddit video found', false);
        resetLater(btn);
        return;
      }

      // The ready-made MP4 is as good as the original: just save it.
      if (packaged && (!video || packaged.height >= (video.height || 0))) {
        await directDownload(btn, packaged.url, filename);
        return;
      }

      // No sound track at all: the plain video file is the whole thing.
      if (video.has_audio === false && video.fallback_url) {
        await directDownload(btn, video.fallback_url, filename);
        return;
      }

      // Best quality: video and sound are separate files, merge them.
      const jobId = crypto.randomUUID();
      jobs.set(jobId, {
        btn,
        filename,
        fallback: packaged
          ? { url: packaged.url, note: '✓ Saved (lower quality)' }
          : video.fallback_url
            ? { url: video.fallback_url, note: '✓ Saved (no sound)' }
            : null,
      });
      setStatus(btn, 'Starting…', true);
      const res = await send({
        type: 'rvd-mux',
        jobId,
        filename,
        dashUrl: video.dash_url,
        fallbackUrl: video.fallback_url,
      });
      if (!res?.ok) await jobFailed(jobId);
    } catch (err) {
      console.error('[Reddit Video Downloader]', err);
      setStatus(btn, '✗ Failed', false);
      resetLater(btn);
    }
  }

  async function jobFailed(jobId) {
    const job = jobs.get(jobId);
    if (!job) return;
    jobs.delete(jobId);
    if (job.fallback) {
      await directDownload(job.btn, job.fallback.url, job.filename, job.fallback.note);
    } else {
      setStatus(job.btn, '✗ Failed', false);
      resetLater(job.btn);
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'rvd-progress') {
      const job = jobs.get(msg.jobId);
      if (job) setStatus(job.btn, msg.text, true);
    } else if (msg.type === 'rvd-done') {
      const job = jobs.get(msg.jobId);
      if (job) {
        jobs.delete(msg.jobId);
        setStatus(job.btn, '✓ Saved', false);
        resetLater(job.btn);
      }
    } else if (msg.type === 'rvd-failed') {
      console.warn('[Reddit Video Downloader] merge failed:', msg.error);
      jobFailed(msg.jobId);
    } else if (msg.type === 'rvd-download-main') {
      downloadMain();
    }
  });

  // Toolbar icon: download the video nearest the middle of the screen, or
  // the current post's video if no player was recognised on the page.
  function downloadMain() {
    let best = null;
    let bestDist = Infinity;
    for (const [player, btn] of buttons) {
      const r = player.getBoundingClientRect();
      if (r.width === 0 || r.bottom < 0 || r.top > innerHeight) continue;
      const dist = Math.abs((r.top + r.bottom) / 2 - innerHeight / 2);
      if (dist < bestDist) {
        bestDist = dist;
        best = [player, btn];
      }
    }
    if (best) {
      if (!best[1].disabled) download(best[0], best[1]);
      return;
    }
    if (!floating) {
      floating = document.createElement('button');
      floating.className = 'rvd-btn rvd-floating';
      document.body.appendChild(floating);
    }
    if (!floating.disabled) download(null, floating);
  }

  // ---------- button placement ----------

  function makeButton(player) {
    const btn = document.createElement('button');
    btn.className = 'rvd-btn';
    btn.textContent = LABEL;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      download(player, btn);
    });
    document.body.appendChild(btn);
    return btn;
  }

  function sync() {
    for (const player of document.querySelectorAll(PLAYER_SEL)) {
      if (!buttons.has(player)) buttons.set(player, makeButton(player));
    }
    for (const [player, btn] of buttons) {
      if (!player.isConnected) {
        if (!btn.disabled) {
          btn.remove();
          buttons.delete(player);
        }
        continue;
      }
      const r = player.getBoundingClientRect();
      const visible = r.width > 120 && r.height > 80 && r.bottom > 100 && r.top < innerHeight;
      btn.style.display = visible ? '' : 'none';
      if (visible) {
        // Stay below Reddit's sticky header while the video scrolls under it.
        const top = Math.max(r.top, 64) + 8;
        btn.style.top = `${top + scrollY}px`;
        btn.style.left = `${r.left + scrollX + 8}px`;
      }
    }
  }

  setInterval(sync, 400);
  addEventListener('scroll', sync, { passive: true });
  addEventListener('resize', sync, { passive: true });
  sync();
})();
