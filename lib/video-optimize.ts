// Compresses a product video in the browser BEFORE it is uploaded, using the
// browser's own video encoder (WebCodecs, via Mediabunny). Any problem
// (unsupported browser, unreadable file, lost audio, no size gain) returns the
// original file, so an upload never fails because of this step.

const MAX_SHORT_SIDE = 720;
const VIDEO_BITRATE = 2_000_000; // ~4.5MB for an 18 second clip
const SKIP_BELOW_BYTES = 2 * 1024 * 1024;

export async function optimizeVideo(file: File): Promise<File> {
  if (file.size < SKIP_BELOW_BYTES || typeof VideoEncoder === 'undefined') return file;

  try {
    const { Input, Output, Conversion, BlobSource, BufferTarget, Mp4OutputFormat, ALL_FORMATS } =
      await import('mediabunny');

    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const target = new BufferTarget();
    // fastStart puts the index at the front, so playback starts before the
    // whole file has downloaded.
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });

    const track = await input.getPrimaryVideoTrack();
    if (!track) return file;
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    // Limit the SHORT side, so vertical reels become 720x1280.
    const resize =
      Math.min(width, height) <= MAX_SHORT_SIDE
        ? {}
        : width < height
          ? { width: MAX_SHORT_SIDE }
          : { height: MAX_SHORT_SIDE };

    const conversion = await Conversion.init({
      input,
      output,
      video: { ...resize, codec: 'avc', bitrate: VIDEO_BITRATE, forceTranscode: true },
    });
    // A dropped video or audio track would silently damage the upload.
    if (!conversion.isValid || conversion.discardedTracks.length > 0) return file;

    await conversion.execute();
    const buffer = target.buffer;
    if (!buffer || buffer.byteLength >= file.size) return file;

    const name = file.name.replace(/\.[^.]+$/, '') + '.mp4';
    return new File([buffer], name, { type: 'video/mp4' });
  } catch (err) {
    console.warn('[video-optimize] using original file:', err);
    return file;
  }
}
