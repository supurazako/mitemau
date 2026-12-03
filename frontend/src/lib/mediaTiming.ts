export function createCaptureTimeline() {
  let offsetUs: number | undefined;
  return {
    observe(timestamp: number) {
      offsetUs ??= Math.round(performance.now() * 1000) - timestamp;
    },
    translate(timestamp: number) {
      return timestamp + (offsetUs ?? 0);
    },
  };
}

export function createPlaybackTimeline(context: AudioContext) {
  let anchor: { mediaUs: number; audioSeconds: number } | undefined;
  const bufferSeconds = 0.12;

  function presentationTime(timestamp: number) {
    if (!anchor) return undefined;
    return anchor.audioSeconds + (timestamp - anchor.mediaUs) / 1_000_000;
  }

  return {
    presentationTime,
    clearAudio() { anchor = undefined; },
    scheduleAudio(timestamp: number) {
      const scheduled = presentationTime(timestamp);
      if (scheduled !== undefined && scheduled >= context.currentTime) {
        return scheduled;
      }

      anchor = {
        mediaUs: timestamp,
        audioSeconds: context.currentTime + bufferSeconds,
      };
      return anchor.audioSeconds;
    },
    now: () => context.currentTime,
  };
}

export type PlaybackTimeline = ReturnType<typeof createPlaybackTimeline>;

// Keep displaying video if there is no audio clock or it is too far from live video.
// Use a narrower window to resume sync so a fluctuating clock does not flip modes.
export function createVideoPlaybackClock(
  timeline: PlaybackTimeline,
  localNow = () => performance.now() / 1000,
) {
  const maxAudioSkewSeconds = 1;
  const resyncWindowSeconds = 0.25;
  let videoAnchor: { mediaUs: number; seconds: number } | undefined;
  let lastTimestamp: number | undefined;

  return {
    observe(timestamp: number) {
      const now = timeline.now();
      const audioTime = timeline.presentationTime(timestamp);
      const maxSkew = videoAnchor ? resyncWindowSeconds : maxAudioSkewSeconds;
      if (audioTime !== undefined && Math.abs(audioTime - now) <= maxSkew) {
        videoAnchor = undefined;
      } else {
        const videoNow = localNow();
        const videoTime = videoAnchor && videoAnchor.seconds + (timestamp - videoAnchor.mediaUs) / 1_000_000;
        if (videoTime === undefined || Math.abs(videoTime - videoNow) > maxAudioSkewSeconds ||
            (lastTimestamp !== undefined && timestamp < lastTimestamp)) {
          videoAnchor = { mediaUs: timestamp, seconds: videoNow };
        }
      }
      lastTimestamp = timestamp;
    },
    presentationTime(timestamp: number) {
      if (!videoAnchor) return timeline.presentationTime(timestamp);
      return videoAnchor.seconds + (timestamp - videoAnchor.mediaUs) / 1_000_000;
    },
    now: () => videoAnchor ? localNow() : timeline.now(),
  };
}
