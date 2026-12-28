'use strict';

const { spawn } = require('child_process');
const dgram = require('dgram');
const { performance } = require('perf_hooks');

function freeUdpPort() {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket('udp4');
    s.once('error', reject);
    s.bind(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/**
 * HomeKit camera whose picture is the radar scope. Frames are drawn on a
 * canvas, piped to ffmpeg as raw video and sent to the viewer as H.264
 * over SRTP. Nothing is rendered while nobody is watching.
 */
class RadarCamera {
  constructor(platform, accessory, renderer, feed) {
    this.platform = platform;
    this.log = platform.log;
    this.hap = platform.api.hap;
    this.accessory = accessory;
    this.renderer = renderer;
    this.feed = feed;
    this.cfg = platform.config;
    this.ffmpegPath = this.cfg.ffmpegPath || 'ffmpeg';
    this.maxFps = Math.max(1, Math.min(30, this.cfg.framesPerSecond || 30));
    this.hardwareFailed = false;
    this.audioUrl = RadarCamera.audioSource(this.cfg, this.log);
    this.pending = new Map(); // sessionId -> prepared session info
    this.sessions = new Map(); // sessionId -> { ffmpeg, timer }

    const hap = this.hap;
    const res = [
      [320, 180, 30], [480, 270, 30], [640, 360, 30], [1280, 720, 30], [1920, 1080, 30],
    ];
    this.controller = new hap.CameraController({
      cameraStreamCount: 3,
      delegate: this,
      streamingOptions: {
        supportedCryptoSuites: [hap.SRTPCryptoSuites.AES_CM_128_HMAC_SHA1_80],
        video: {
          resolutions: res,
          codec: {
            profiles: [hap.H264Profile.BASELINE, hap.H264Profile.MAIN, hap.H264Profile.HIGH],
            levels: [hap.H264Level.LEVEL3_1, hap.H264Level.LEVEL3_2, hap.H264Level.LEVEL4_0],
          },
        },
        audio: {
          twoWayAudio: false,
          codecs: [
            { type: hap.AudioStreamingCodecType.AAC_ELD, samplerate: hap.AudioStreamingSamplerate.KHZ_16 },
            { type: hap.AudioStreamingCodecType.OPUS, samplerate: hap.AudioStreamingSamplerate.KHZ_24 },
          ],
        },
      },
    });
    accessory.configureController(this.controller);
  }

  /**
   * Works out the audio source: an explicit stream URL, or a LiveATC feed ID.
   * Only plain network streams are accepted.
   */
  static audioSource(cfg, log) {
    const u = String(cfg.audioUrl || '').trim();
    if (u) {
      if (!/^(https?|rtsp|rtsps|icy):\/\/[^\s]+$/i.test(u)) {
        log.warn('The audio stream URL must start with http://, https:// or rtsp://. Audio is off.');
        return null;
      }
      return u;
    }
    const feed = String(cfg.liveAtcFeed || '').trim().toLowerCase();
    if (!feed) return null;
    if (!/^[a-z0-9_]{2,40}$/.test(feed)) {
      log.warn('The LiveATC feed ID should look like "kjfk_twr" (letters, digits and underscores). Audio is off.');
      return null;
    }
    log.info(`Audio: LiveATC feed "${feed}". LiveATC restricts third-party use of its streams; using this feed is your responsibility.`);
    return `https://d.liveatc.net/${feed}`;
  }

  /** Second ffmpeg that relays the configured audio stream to the viewer. */
  startAudio(session, info, a) {
    const hap = this.hap;
    const opus = a.codec === hap.AudioStreamingCodecType.OPUS;
    const rate = a.sample_rate || 16;
    const args = ['-hide_banner', '-loglevel', 'error'];
    if (/^https?:/i.test(this.audioUrl)) args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
    // -re paces the input at real time, so a server's start-up burst is not flooded to the viewer.
    args.push('-re', '-i', this.audioUrl, '-vn', '-sn', '-dn');
    if (opus) args.push('-codec:a', 'libopus', '-application', 'lowdelay', '-frame_duration', '20');
    else args.push('-codec:a', 'libfdk_aac', '-profile:a', 'aac_eld', '-flags', '+global_header');
    const host = info.ipv6 ? `[${info.address}]` : info.address;
    args.push('-ar', `${rate}k`, '-b:a', `${a.max_bit_rate || 24}k`, '-ac', String(a.channel || 1),
      '-payload_type', String(a.pt), '-ssrc', String(info.audioSSRC),
      '-f', 'rtp', '-srtp_out_suite', 'AES_CM_128_HMAC_SHA1_80', '-srtp_out_params', info.audioSRTP.toString('base64'),
      `srtp://${host}:${info.audioPort}?rtcpport=${info.audioPort}&localrtcpport=${info.audioReturnPort}&pkt_size=188`);
    const ff = spawn(this.ffmpegPath, args, { env: process.env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    ff.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-600); });
    ff.on('error', (e) => this.log.warn(`Audio could not start: ${e.message}`));
    ff.on('close', (code) => {
      if (code && code !== 255 && !session.stopped) this.log.warn(`Audio stream ended (${opus ? 'libopus' : 'libfdk_aac'}): ${stderr.trim()}`);
    });
    session.audio = ff;
  }

  // ---- stills -----------------------------------------------------------

  handleSnapshotRequest(request, callback) {
    try {
      this.renderer.draw(this.feed);
      callback(undefined, this.renderer.jpeg(request.width, request.height));
    } catch (e) {
      this.log.error(`Snapshot failed: ${e.message}`);
      callback(e);
    }
  }

  // ---- live stream ------------------------------------------------------

  async prepareStream(request, callback) {
    try {
      const hap = this.hap;
      const videoReturnPort = await freeUdpPort();
      const audioReturnPort = await freeUdpPort();
      const videoSSRC = hap.CameraController.generateSynchronisationSource();
      const audioSSRC = hap.CameraController.generateSynchronisationSource();
      this.pending.set(request.sessionID, {
        address: request.targetAddress,
        ipv6: request.addressVersion === 'ipv6',
        videoPort: request.video.port,
        videoReturnPort,
        videoSRTP: Buffer.concat([request.video.srtp_key, request.video.srtp_salt]),
        videoSSRC,
        audioPort: request.audio.port,
        audioReturnPort,
        audioSRTP: Buffer.concat([request.audio.srtp_key, request.audio.srtp_salt]),
        audioSSRC,
      });
      callback(undefined, {
        video: { port: videoReturnPort, ssrc: videoSSRC, srtp_key: request.video.srtp_key, srtp_salt: request.video.srtp_salt },
        audio: { port: audioReturnPort, ssrc: audioSSRC, srtp_key: request.audio.srtp_key, srtp_salt: request.audio.srtp_salt },
      });
    } catch (e) {
      callback(e);
    }
  }

  handleStreamRequest(request, callback) {
    const type = this.hap.StreamRequestTypes;
    switch (request.type) {
      case type.START:
        this.startStream(request, callback);
        break;
      case type.RECONFIGURE:
        callback();
        break;
      case type.STOP:
      default:
        this.stopStream(request.sessionID);
        callback();
        break;
    }
  }

  encoderArgs(profile, level, fps, bitrate) {
    const wanted = this.cfg.videoEncoder || 'auto';
    const hardware = wanted === 'h264_videotoolbox'
      || (wanted === 'auto' && process.platform === 'darwin' && !this.hardwareFailed);
    if (hardware) {
      // Apple's hardware encoder: far less CPU than libx264 at 30 fps.
      return {
        name: 'h264_videotoolbox',
        args: ['-codec:v', 'h264_videotoolbox', '-realtime', '1', '-allow_sw', '1', '-profile:v', profile,
          '-b:v', `${bitrate}k`, '-maxrate', `${bitrate}k`, '-bufsize', `${bitrate * 2}k`],
      };
    }
    const name = wanted === 'auto' ? 'libx264' : wanted;
    const args = ['-codec:v', name];
    if (name === 'libx264') args.push('-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', profile, '-level:v', level);
    args.push('-b:v', `${bitrate}k`, '-maxrate', `${bitrate}k`, '-bufsize', `${bitrate * 2}k`);
    return { name, args };
  }

  startStream(request, callback) {
    const info = this.pending.get(request.sessionID);
    if (!info) {
      callback(new Error('unknown stream session'));
      return;
    }
    this.pending.delete(request.sessionID);

    const hap = this.hap;
    const v = request.video;
    const fps = Math.max(1, Math.min(this.maxFps, v.fps || this.maxFps));
    // Apple Home asks for very low bitrates (a few hundred kbps), which turns thin
    // lines and small text to mush. Unless told to follow it, use a bitrate that
    // suits a drawn picture at the size requested.
    const asked = v.max_bit_rate || 2000;
    // Apple Home often asks for a small picture (640x360 is common) and scales
    // it up on screen, which blurs text. Unless set to follow the request, the
    // stream is sent at the size it was drawn.
    const high = this.cfg.videoQuality !== 'homekit';
    // streamResolution: 'full' sends the drawn size, 'requested' sends what was asked for.
    const full = this.cfg.streamResolution !== 'requested';
    const outW = full ? Math.max(v.width, this.renderer.width) : v.width;
    const outH = full ? Math.max(v.height, this.renderer.height) : v.height;
    let bitrate;
    if (this.cfg.videoQuality === 'homekit') bitrate = Math.max(300, asked);
    else if (Number(this.cfg.bitrateKbps) > 0) bitrate = Math.min(20000, Math.max(300, Number(this.cfg.bitrateKbps)));
    else bitrate = Math.max(asked, outH >= 1080 ? 8000 : outH >= 720 ? 4500 : 1500);
    const profile = { [hap.H264Profile.BASELINE]: 'baseline', [hap.H264Profile.MAIN]: 'main', [hap.H264Profile.HIGH]: 'high' }[v.profile] || 'main';
    const level = full ? '4.0' : ({ [hap.H264Level.LEVEL3_1]: '3.1', [hap.H264Level.LEVEL3_2]: '3.2', [hap.H264Level.LEVEL4_0]: '4.0' }[v.level] || '4.0');
    const { width: rw, height: rh } = this.renderer;
    const host = info.ipv6 ? `[${info.address}]` : info.address;
    const mtu = v.mtu || 1316;
    const enc = this.encoderArgs(profile, level, fps, bitrate);
    const filter = (outW === rw && outH === rh)
      ? 'null'
      : `scale=${outW}:${outH}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2`;

    const args = [
      '-hide_banner', '-loglevel', 'error',
      // Frames are stamped with the time they arrive, and the output is held
      // at a constant rate, so a late frame never makes the picture fall behind.
      '-use_wallclock_as_timestamps', '1', '-fflags', 'nobuffer',
      '-f', 'rawvideo', '-pix_fmt', 'rgba', '-video_size', `${rw}x${rh}`, '-framerate', String(fps), '-i', 'pipe:0',
      '-an', '-sn', '-dn',
      ...enc.args,
      '-pix_fmt', 'yuv420p', '-color_range', 'mpeg',
      '-filter:v', filter,
      '-fps_mode', 'cfr', '-r', String(fps), '-g', String(fps * 2), '-bf', '0',
      '-payload_type', String(v.pt), '-ssrc', String(info.videoSSRC),
      '-f', 'rtp', '-srtp_out_suite', 'AES_CM_128_HMAC_SHA1_80', '-srtp_out_params', info.videoSRTP.toString('base64'),
      `srtp://${host}:${info.videoPort}?rtcpport=${info.videoPort}&localrtcpport=${info.videoReturnPort}&pkt_size=${mtu}`,
    ];

    const ffmpeg = spawn(this.ffmpegPath, args, { env: process.env, stdio: ['pipe', 'ignore', 'pipe'] });
    const session = { ffmpeg, timer: null, started: false, startedAt: Date.now(), frames: 0, dropped: 0, renderMs: 0, encoder: enc.name, stopped: false };
    this.sessions.set(request.sessionID, session);

    let stderr = '';
    ffmpeg.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-800); });
    ffmpeg.stdin.on('error', () => { /* viewer went away; 'close' handles it */ });
    ffmpeg.on('error', (e) => {
      this.log.error(`Could not start ffmpeg (${this.ffmpegPath}): ${e.message}`);
      if (!session.started) {
        session.started = true;
        callback(e);
      }
      this.stopStream(request.sessionID);
    });
    ffmpeg.on('close', (code) => {
      const wasLive = this.sessions.has(request.sessionID);
      if (code && code !== 255 && wasLive) {
        this.log.error(`ffmpeg (${enc.name}) ended with code ${code}: ${stderr.trim()}`);
        if (enc.name === 'h264_videotoolbox' && (this.cfg.videoEncoder || 'auto') === 'auto' && Date.now() - session.startedAt < 5000) {
          this.hardwareFailed = true;
          this.log.warn('The hardware encoder did not start. Using libx264 from now on: open the camera again.');
        }
      }
      this.stopStream(request.sessionID);
      if (wasLive) this.controller.forceStopStreamingSession(request.sessionID);
    });

    // Frame pump on a fixed schedule. If ffmpeg has not taken the previous
    // frame yet, this one is skipped rather than queued, so delay cannot build up.
    const interval = 1000 / fps;
    let next = performance.now();
    let busy = false;
    const pump = () => {
      if (session.stopped) return;
      const now = performance.now();
      if (now >= next - 1) {
        if (busy || !ffmpeg.stdin.writable) {
          session.dropped += 1;
        } else {
          try {
            const t0 = performance.now();
            this.renderer.draw(this.feed);
            const frame = this.renderer.rgba();
            session.renderMs += performance.now() - t0;
            session.frames += 1;
            busy = true;
            ffmpeg.stdin.write(frame, () => { busy = false; });
          } catch (e) {
            this.log.error(`Frame render failed: ${e.message}`);
          }
        }
        next += interval;
        if (now - next > interval * 3) next = now + interval; // fell far behind: resync
      }
      session.timer = setTimeout(pump, Math.max(1, next - performance.now()));
    };
    pump();

    if (this.audioUrl && request.audio) this.startAudio(session, info, request.audio);

    this.log.info(`Radar stream started: ${outW}x${outH} at ${fps} fps, ${bitrate} kbps (viewer asked for ${v.width}x${v.height} at ${asked} kbps), ${enc.name}, rendering ${rw}x${rh}${this.audioUrl ? ', with audio' : ''}.`);
    session.started = true;
    callback();
  }

  stopStream(sessionID) {
    this.pending.delete(sessionID);
    const s = this.sessions.get(sessionID);
    if (!s) return;
    this.sessions.delete(sessionID);
    s.stopped = true;
    if (s.timer) clearTimeout(s.timer);
    try { s.ffmpeg.stdin.end(); } catch (e) { /* already closed */ }
    if (s.audio) { try { s.audio.kill('SIGKILL'); } catch (e) { /* gone */ } }
    setTimeout(() => { try { s.ffmpeg.kill('SIGKILL'); } catch (e) { /* gone */ } }, 1500);
    const secs = Math.max(0.001, (Date.now() - s.startedAt) / 1000);
    this.log.info(`Radar stream stopped after ${secs.toFixed(0)} s: ${(s.frames / secs).toFixed(1)} fps sent, `
      + `${s.frames ? (s.renderMs / s.frames).toFixed(1) : '0'} ms per frame to draw, ${s.dropped} frames skipped.`);
  }

  shutdown() {
    for (const id of Array.from(this.sessions.keys())) this.stopStream(id);
  }
}

module.exports = { RadarCamera };
