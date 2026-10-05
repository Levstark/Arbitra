import type { ImageMetrics } from "@/lib/intelligence/creative";

/**
 * Measure a user's image locally in the browser (nothing is uploaded). Stats come from a
 * downscaled copy (longest side 256px); width/height are the original dimensions.
 */
export async function measureImage(file: File): Promise<ImageMetrics> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("This file couldn't be read as an image."));
      el.src = url;
    });
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    const scale = 256 / Math.max(width, height, 1);
    const w = Math.max(1, Math.round(width * Math.min(1, scale)));
    const h = Math.max(1, Math.round(height * Math.min(1, scale)));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Your browser can't analyse images here.");
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const lum = new Float32Array(w * h);
    let sum = 0;
    let hi = 0;
    let lo = 0;
    for (let i = 0; i < w * h; i++) {
      const y = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
      lum[i] = y;
      sum += y;
      if (y >= 250) hi++;
      if (y <= 5) lo++;
    }
    const n = w * h;
    const mean = sum / n;
    let varSum = 0;
    for (let i = 0; i < n; i++) varSum += (lum[i] - mean) ** 2;

    // border pixels → background estimate
    const border: number[] = [];
    const borderRgb: Array<[number, number, number]> = [];
    const push = (x: number, y: number) => {
      const i = y * w + x;
      border.push(lum[i]);
      borderRgb.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
    };
    for (let x = 0; x < w; x++) {
      push(x, 0);
      push(x, h - 1);
    }
    for (let y = 1; y < h - 1; y++) {
      push(0, y);
      push(w - 1, y);
    }
    const bMean = border.reduce((a, b) => a + b, 0) / border.length;
    const bSd = Math.sqrt(border.reduce((a, b) => a + (b - bMean) ** 2, 0) / border.length);
    const edgeUniformity = Math.max(0, Math.min(1, 1 - bSd / 40));
    const backgroundWhiteness = Math.max(0, Math.min(1, (bMean - 180) / 70));
    const bg = borderRgb.reduce((a, c) => [a[0] + c[0], a[1] + c[1], a[2] + c[2]], [0, 0, 0]).map((v) => v / borderRgb.length);

    // subject bounding box: pixels that differ clearly from the background colour
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const d = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
        if (d > 60) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    const hasSubject = maxX >= 0;
    const subjectFillRatio = hasSubject ? ((maxX - minX + 1) * (maxY - minY + 1)) / n : 0;
    const subjectTouchesEdge = hasSubject && (minX <= 0 || minY <= 0 || maxX >= w - 1 || maxY >= h - 1);

    // edge density (simple gradient magnitude)
    let edges = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const gx = lum[y * w + x + 1] - lum[y * w + x - 1];
        const gy = lum[(y + 1) * w + x] - lum[(y - 1) * w + x];
        if (Math.abs(gx) + Math.abs(gy) > 60) edges++;
      }
    }
    return {
      width,
      height,
      meanLuminance: Math.round(mean),
      contrast: Math.round(Math.sqrt(varSum / n)),
      clippedHighlightsPct: Math.round((hi / n) * 1000) / 10,
      clippedShadowsPct: Math.round((lo / n) * 1000) / 10,
      edgeUniformity: Math.round(edgeUniformity * 100) / 100,
      backgroundWhiteness: Math.round(backgroundWhiteness * 100) / 100,
      subjectFillRatio: Math.round(subjectFillRatio * 100) / 100,
      edgeDensity: Math.round((edges / Math.max(1, (w - 2) * (h - 2))) * 1000) / 1000,
      subjectTouchesEdge,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
