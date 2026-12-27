/*
 * scanner-core.js - dependency-free classical CV core for the Atlas v3.8
 * guided 360 card scanner (evolved in place from v3.7).
 *
 * Shared by the browser app (window.ScannerCore) and the Node test harness
 * (require). No DOM, no CDN, no build step.
 *
 * Pipeline: RGBA -> grayscale -> box blur -> candidate segmentations
 * (Otsu both polarities, with morphological closing) -> connected
 * components -> convex hull -> quad approximation -> quad scoring
 * (card aspect 63x88mm, area, position, angles, edge support) ->
 * temporal tracking with jitter metric.
 *
 * Design rule from Atlas research: raw frames are evidence, everything
 * here only proposes measurements with uncertainty. Nothing in this file
 * estimates a grade or a probability.
 */
(function (global) {
  'use strict';

  var CARD_ASPECT = 63 / 88; // width / height, standard trading card

  // ---------- basic image ops (typed arrays, row-major) ----------

  function rgbaToGray(rgba, w, h) {
    var gray = new Float32Array(w * h);
    for (var i = 0, p = 0; i < w * h; i++, p += 4) {
      gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }
    return gray;
  }

  // Separable box blur, radius r. Edge-clamped.
  function boxBlur(src, w, h, r) {
    if (r <= 0) return Float32Array.from(src);
    var tmp = new Float32Array(w * h);
    var out = new Float32Array(w * h);
    var x, y, i, acc, n;
    for (y = 0; y < h; y++) {
      acc = 0;
      for (i = -r; i <= r; i++) acc += src[y * w + Math.min(w - 1, Math.max(0, i))];
      for (x = 0; x < w; x++) {
        tmp[y * w + x] = acc / (2 * r + 1);
        acc -= src[y * w + Math.min(w - 1, Math.max(0, x - r))];
        acc += src[y * w + Math.min(w - 1, Math.max(0, x + r + 1))];
      }
    }
    for (x = 0; x < w; x++) {
      acc = 0;
      for (i = -r; i <= r; i++) acc += tmp[Math.min(h - 1, Math.max(0, i)) * w + x];
      for (y = 0; y < h; y++) {
        out[y * w + x] = acc / (2 * r + 1);
        acc -= tmp[Math.min(h - 1, Math.max(0, y - r)) * w + x];
        acc += tmp[Math.min(h - 1, Math.max(0, y + r + 1)) * w + x];
      }
    }
    return out;
  }

  function otsuThreshold(gray) {
    var hist = new Float64Array(256);
    var i, v;
    for (i = 0; i < gray.length; i++) {
      v = gray[i] < 0 ? 0 : gray[i] > 255 ? 255 : (gray[i] | 0);
      hist[v]++;
    }
    var total = gray.length;
    var sum = 0;
    for (i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, best = -1, thresh = 127;
    for (i = 0; i < 256; i++) {
      wB += hist[i];
      if (wB === 0) continue;
      var wF = total - wB;
      if (wF === 0) break;
      sumB += i * hist[i];
      var mB = sumB / wB;
      var mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thresh = i; }
    }
    return thresh;
  }

  // Binary image (Uint8 0/1). invert=false keeps pixels > thresh.
  function threshold(gray, thresh, invert) {
    var bin = new Uint8Array(gray.length);
    for (var i = 0; i < gray.length; i++) {
      var above = gray[i] > thresh;
      bin[i] = (above !== invert) ? 1 : 0;
    }
    return bin;
  }

  // Morphological closing (dilate then erode) with square radius r.
  // Bridges holo streaks and print texture that split the card mask.
  function morph(bin, w, h, r, dilate) {
    var tmp = new Uint8Array(w * h);
    var out = new Uint8Array(w * h);
    var x, y, i, hit;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        hit = dilate ? 0 : 1;
        for (i = -r; i <= r; i++) {
          var xx = Math.min(w - 1, Math.max(0, x + i));
          var v = bin[y * w + xx];
          if (dilate && v) { hit = 1; break; }
          if (!dilate && !v) { hit = 0; break; }
        }
        tmp[y * w + x] = hit;
      }
    }
    for (x = 0; x < w; x++) {
      for (y = 0; y < h; y++) {
        hit = dilate ? 0 : 1;
        for (i = -r; i <= r; i++) {
          var yy = Math.min(h - 1, Math.max(0, y + i));
          var v2 = tmp[yy * w + x];
          if (dilate && v2) { hit = 1; break; }
          if (!dilate && !v2) { hit = 0; break; }
        }
        out[y * w + x] = hit;
      }
    }
    return out;
  }

  function closing(bin, w, h, r) {
    return morph(morph(bin, w, h, r, true), w, h, r, false);
  }

  // ---------- components and hull ----------

  // Label connected components (4-connectivity). Returns the largest few
  // components as {size, points} where points are boundary-ish samples:
  // we keep every pixel of small images is too much, so keep pixels on a
  // stride plus extremes. Hull only needs the outer envelope.
  function components(bin, w, h, minSize, maxKeep) {
    var labels = new Int32Array(w * h).fill(-1);
    var comps = [];
    var stack = new Int32Array(w * h);
    for (var start = 0; start < w * h; start++) {
      if (!bin[start] || labels[start] !== -1) continue;
      var id = comps.length;
      var sp = 0;
      stack[sp++] = start;
      labels[start] = id;
      var size = 0;
      var pts = [];
      while (sp > 0) {
        var idx = stack[--sp];
        size++;
        var x = idx % w;
        var y = (idx / w) | 0;
        // boundary test: any 4-neighbor empty or out of frame
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1 ||
            !bin[idx - 1] || !bin[idx + 1] || !bin[idx - w] || !bin[idx + w]) {
          pts.push([x, y]);
        }
        if (x > 0 && bin[idx - 1] && labels[idx - 1] === -1) { labels[idx - 1] = id; stack[sp++] = idx - 1; }
        if (x < w - 1 && bin[idx + 1] && labels[idx + 1] === -1) { labels[idx + 1] = id; stack[sp++] = idx + 1; }
        if (y > 0 && bin[idx - w] && labels[idx - w] === -1) { labels[idx - w] = id; stack[sp++] = idx - w; }
        if (y < h - 1 && bin[idx + w] && labels[idx + w] === -1) { labels[idx + w] = id; stack[sp++] = idx + w; }
      }
      if (size >= minSize) comps.push({ size: size, points: pts });
    }
    comps.sort(function (a, b) { return b.size - a.size; });
    return comps.slice(0, maxKeep || 4);
  }

  function cross(o, a, b) {
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  }

  // Andrew monotone chain. Returns hull points CCW, no duplicate last point.
  function convexHull(points) {
    if (points.length < 3) return points.slice();
    // Prefilter to row/column extremes: hull vertices are always among
    // them, and this cuts thousands of boundary points to hundreds.
    if (points.length > 400) {
      var keep = {};
      var rowMin = {}, rowMax = {}, colMin = {}, colMax = {};
      for (var pi = 0; pi < points.length; pi++) {
        var px = points[pi][0], py = points[pi][1];
        if (rowMin[py] === undefined || px < rowMin[py][0]) rowMin[py] = points[pi];
        if (rowMax[py] === undefined || px > rowMax[py][0]) rowMax[py] = points[pi];
        if (colMin[px] === undefined || py < colMin[px][1]) colMin[px] = points[pi];
        if (colMax[px] === undefined || py > colMax[px][1]) colMax[px] = points[pi];
      }
      [rowMin, rowMax, colMin, colMax].forEach(function (m) {
        Object.keys(m).forEach(function (k) { keep[m[k][0] + ',' + m[k][1]] = m[k]; });
      });
      points = Object.keys(keep).map(function (k) { return keep[k]; });
    }
    var pts = points.slice().sort(function (a, b) {
      return a[0] - b[0] || a[1] - b[1];
    });
    var lower = [];
    var upper = [];
    var i, p;
    for (i = 0; i < pts.length; i++) {
      p = pts[i];
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    for (i = pts.length - 1; i >= 0; i--) {
      p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function triArea(a, b, c) {
    return Math.abs(cross(a, b, c)) / 2;
  }

  // Reduce a convex polygon to 4 vertices by repeatedly removing the
  // vertex whose triangle with its neighbors has the smallest area
  // (Visvalingam). Robust for rounded card corners on the hull.
  function approxQuad(hull) {
    var poly = hull.slice();
    if (poly.length < 4) return null;
    while (poly.length > 4) {
      var bestI = 0, bestA = Infinity;
      for (var i = 0; i < poly.length; i++) {
        var prev = poly[(i + poly.length - 1) % poly.length];
        var next = poly[(i + 1) % poly.length];
        var a = triArea(prev, poly[i], next);
        if (a < bestA) { bestA = a; bestI = i; }
      }
      poly.splice(bestI, 1);
    }
    return poly;
  }

  // Order 4 points as TL, TR, BR, BL (image coords, y down).
  function orderCorners(quad) {
    var cx = 0, cy = 0, i;
    for (i = 0; i < 4; i++) { cx += quad[i][0]; cy += quad[i][1]; }
    cx /= 4; cy /= 4;
    var sorted = quad.slice().sort(function (a, b) {
      return Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx);
    });
    // atan2 order starting at angle -pi..pi gives TL-ish first after rotate:
    // find point with min x+y as TL, then walk clockwise in image coords.
    var tl = 0, best = Infinity;
    for (i = 0; i < 4; i++) {
      var s = sorted[i][0] + sorted[i][1];
      if (s < best) { best = s; tl = i; }
    }
    var out = [];
    for (i = 0; i < 4; i++) out.push(sorted[(tl + i) % 4]);
    // sorted by atan2 in y-down coords walks clockwise visually:
    // TL -> TR -> BR -> BL. Verify signed area sign, flip if needed.
    var area2 = 0;
    for (i = 0; i < 4; i++) {
      var a = out[i], b = out[(i + 1) % 4];
      area2 += a[0] * b[1] - b[0] * a[1];
    }
    if (area2 < 0) out = [out[0], out[3], out[2], out[1]];
    return out;
  }

  function dist(a, b) {
    var dx = a[0] - b[0], dy = a[1] - b[1];
    return Math.sqrt(dx * dx + dy * dy);
  }

  function polygonArea(quad) {
    var a = 0;
    for (var i = 0; i < quad.length; i++) {
      var p = quad[i], q = quad[(i + 1) % quad.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return Math.abs(a) / 2;
  }

  // Mean gradient magnitude sampled along quad edges. A real card edge on
  // a contrasting mat has strong support; a hallucinated quad does not.
  function edgeSupport(gray, w, h, quad, rgba) {
    var total = 0, n = 0;
    for (var e = 0; e < 4; e++) {
      var a = quad[e], b = quad[(e + 1) % 4];
      var steps = Math.max(8, Math.floor(dist(a, b) / 3));
      for (var s = 0; s <= steps; s++) {
        var t = s / steps;
        var x = Math.round(a[0] + (b[0] - a[0]) * t);
        var y = Math.round(a[1] + (b[1] - a[1]) * t);
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
        var gx = gray[y * w + x + 1] - gray[y * w + x - 1];
        var gy = gray[(y + 1) * w + x] - gray[(y - 1) * w + x];
        var mag = Math.sqrt(gx * gx + gy * gy);
        if (rgba) {
          // Color gradient: a gold border on a gray sleeve is invisible
          // in luminance but strong in the blue channel.
          for (var ch = 0; ch < 3; ch++) {
            var cx2 = rgba[(y * w + x + 1) * 4 + ch] - rgba[(y * w + x - 1) * 4 + ch];
            var cy2 = rgba[((y + 1) * w + x) * 4 + ch] - rgba[((y - 1) * w + x) * 4 + ch];
            var cm = Math.sqrt(cx2 * cx2 + cy2 * cy2);
            if (cm > mag) mag = cm;
          }
        }
        total += mag;
        n++;
      }
    }
    return n ? total / n : 0;
  }

  // Score a candidate quad. Higher is better; returns null if implausible.
  function scoreQuad(quad, w, h, gray, fillRatio, rgba) {
    var top = dist(quad[0], quad[1]);
    var right = dist(quad[1], quad[2]);
    var bottom = dist(quad[2], quad[3]);
    var left = dist(quad[3], quad[0]);
    var avgW = (top + bottom) / 2;
    var avgH = (left + right) / 2;
    if (avgW < 20 || avgH < 20) return null;
    var aspect = avgW / avgH;
    // Allow portrait or landscape presentation of the same card.
    var aspectErr = Math.min(
      Math.abs(Math.log(aspect / CARD_ASPECT)),
      Math.abs(Math.log(aspect / (1 / CARD_ASPECT)))
    );
    if (aspectErr > 0.22) return null; // perspective can stretch, not this much
    var area = polygonArea(quad);
    var areaFrac = area / (w * h);
    if (areaFrac < 0.04 || areaFrac > 0.92) return null;
    // Corner angles: perspective tilt keeps them roughly 55..125 deg.
    var anglePenalty = 0;
    for (var i = 0; i < 4; i++) {
      var prev = quad[(i + 3) % 4], cur = quad[i], next = quad[(i + 1) % 4];
      var v1 = [prev[0] - cur[0], prev[1] - cur[1]];
      var v2 = [next[0] - cur[0], next[1] - cur[1]];
      var m1 = Math.hypot(v1[0], v1[1]), m2 = Math.hypot(v2[0], v2[1]);
      if (m1 === 0 || m2 === 0) return null;
      var cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (m1 * m2);
      cos = Math.max(-1, Math.min(1, cos));
      var deg = Math.acos(cos) * 180 / Math.PI;
      if (deg < 45 || deg > 140) return null;
      anglePenalty += Math.abs(deg - 90) / 90;
    }
    var cx = (quad[0][0] + quad[2][0]) / 2;
    var cy = (quad[0][1] + quad[2][1]) / 2;
    var centerDist = Math.hypot(cx - w / 2, cy - h / 2) / Math.hypot(w / 2, h / 2);
    // Ideal guided framing: card fills 25 to 65 percent of frame area.
    // This is also the main defense against sleeve/holder outer rectangles,
    // which present larger than the card inside them.
    // Monotonic up to guided framing size so the true outer border beats
    // the printed inner frame nested inside it. Sleeve outer rectangles
    // benefit too; that failure mode is measured in tests and handled by
    // instructing out-of-sleeve capture, not hidden by scoring tricks.
    var areaScore = areaFrac > 0.65 ? Math.max(0, 1 - (areaFrac - 0.65) / 0.3)
      : Math.sqrt(Math.min(1, areaFrac / 0.5));
    var support = edgeSupport(gray, w, h, quad, rgba);
    var supportScore = Math.min(1, support / 110);
    var fill = (typeof fillRatio === 'number') ? fillRatio : 1;
    var score =
      2.2 * (1 - Math.min(1, aspectErr / 0.22)) +
      2.4 * areaScore +
      1.2 * supportScore +
      0.3 * Math.min(1, fill / 0.45) +
      0.6 * (1 - Math.min(1, centerDist)) -
      0.5 * anglePenalty;
    return {
      score: score, aspect: aspect, areaFrac: areaFrac,
      edgeSupport: support, fillRatio: fill, centerDist: centerDist
    };
  }


  // Refine quad corners by fitting a line to hull points near each edge
  // and intersecting adjacent lines. Hull-vertex quads sit a few px inside
  // true corners (staircase boundary, rounded corners); line intersection
  // recovers the geometric corner. Falls back to input quad if unstable.
  function refineQuad(hull, quad) {
    var lines = [];
    for (var e = 0; e < 4; e++) {
      var a = quad[e], b = quad[(e + 1) % 4];
      var ex = b[0] - a[0], ey = b[1] - a[1];
      var len = Math.hypot(ex, ey) || 1;
      var pts = [];
      for (var i = 0; i < hull.length; i++) {
        var p = hull[i];
        var t = ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (len * len);
        if (t < 0.08 || t > 0.92) continue;
        var d = Math.abs((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / len;
        if (d <= 3.5) pts.push(p);
      }
      if (pts.length < 6) return quad;
      var mx = 0, my = 0;
      pts.forEach(function (p) { mx += p[0]; my += p[1]; });
      mx /= pts.length; my /= pts.length;
      var sxx = 0, syy = 0, sxy = 0;
      pts.forEach(function (p) {
        var dx = p[0] - mx, dy = p[1] - my;
        sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
      });
      var theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      lines.push({ point: [mx, my], dir: [Math.cos(theta), Math.sin(theta)] });
    }
    var out = [];
    for (var c = 0; c < 4; c++) {
      var l1 = lines[(c + 3) % 4], l2 = lines[c];
      var den = l1.dir[0] * l2.dir[1] - l1.dir[1] * l2.dir[0];
      if (Math.abs(den) < 1e-6) return quad;
      var dx2 = l2.point[0] - l1.point[0];
      var dy2 = l2.point[1] - l1.point[1];
      var t2 = (dx2 * l2.dir[1] - dy2 * l2.dir[0]) / den;
      var corner = [l1.point[0] + t2 * l1.dir[0], l1.point[1] + t2 * l1.dir[1]];
      if (dist(corner, quad[c]) > 14) return quad;
      out.push(corner);
    }
    return out;
  }

  // Main detector. rgba: Uint8ClampedArray-like. Returns best detection
  // or null. Detection corners are in input pixel coordinates, TL TR BR BL.
  function detectCard(rgba, w, h, opts) {
    opts = opts || {};
    var gray = rgbaToGray(rgba, w, h);
    var blurred = boxBlur(gray, w, h, 2);
    // Segment on several planes. Grayscale alone loses colored borders on
    // colored mats (gold on gray sleeve, red on red mat). Chroma (max-min
    // channel) isolates saturated print from neutral mat/sleeve.
    var planes = [{ name: 'gray', data: blurred, closeR: 2 }];
    var channelNames = ['red', 'green', 'blue'];
    var channelPlanes = [];
    for (var chI = 0; chI < 3; chI++) {
      var plane = new Float32Array(w * h);
      var mean = 0;
      for (var pxI = 0; pxI < w * h; pxI++) { plane[pxI] = rgba[pxI * 4 + chI]; mean += plane[pxI]; }
      mean /= (w * h);
      var variance = 0;
      for (var pxK = 0; pxK < w * h; pxK += 4) variance += (plane[pxK] - mean) * (plane[pxK] - mean);
      channelPlanes.push({ name: channelNames[chI], raw: plane, variance: variance, closeR: 1 });
    }
    channelPlanes.sort(function (a, b) { return b.variance - a.variance; });
    channelPlanes.slice(0, 2).forEach(function (cp) {
      planes.push({ name: cp.name, data: boxBlur(cp.raw, w, h, 2), closeR: cp.closeR });
    });
    var chroma = new Float32Array(w * h);
    for (var pxJ = 0; pxJ < w * h; pxJ++) {
      var r0 = rgba[pxJ * 4], g0 = rgba[pxJ * 4 + 1], b0 = rgba[pxJ * 4 + 2];
      chroma[pxJ] = Math.max(r0, g0, b0) - Math.min(r0, g0, b0);
    }
    planes.push({ name: 'chroma', data: boxBlur(chroma, w, h, 2), closeR: 2 });
    var candidates = [];
    var polarities = [false, true];
    for (var pl = 0; pl < planes.length; pl++) {
    var thresh = otsuThreshold(planes[pl].data);
    for (var p = 0; p < polarities.length; p++) {
      var bin = threshold(planes[pl].data, thresh, polarities[p]);
      bin = closing(bin, w, h, planes[pl].closeR);
      var comps = components(bin, w, h, Math.floor(w * h * 0.03), 3);
      for (var c = 0; c < comps.length; c++) {
        var hull = convexHull(comps[c].points);
        if (hull.length < 4) continue;
        var quadRaw = approxQuad(hull);
        if (!quadRaw) continue;
        var quad = refineQuad(hull, orderCorners(quadRaw));
        var fill = comps[c].size / Math.max(1, polygonArea(quad));
        var scored = scoreQuad(quad, w, h, blurred, fill, rgba);
        if (!scored) continue;
        candidates.push({
          corners: quad,
          score: scored.score,
          aspect: scored.aspect,
          areaFrac: scored.areaFrac,
          edgeSupport: scored.edgeSupport,
          fillRatio: scored.fillRatio,
          plane: planes[pl].name,
          polarity: polarities[p] ? 'dark-on-light' : 'light-on-dark'
        });
      }
    }
    }
    if (!candidates.length) return null;
    // Dedupe near-identical quads found on several planes, keep best score.
    candidates.sort(function (a, b) { return b.score - a.score; });
    var deduped = [];
    candidates.forEach(function (cand) {
      var dup = deduped.some(function (kept) {
        var d = 0;
        for (var i = 0; i < 4; i++) d += dist(cand.corners[i], kept.corners[i]);
        return d / 4 < 6;
      });
      if (!dup) deduped.push(cand);
    });
    candidates = deduped;
    // Sleeve/holder defense: a quad that fully contains another plausible
    // card quad with a thin uniform margin is probably the holder, not
    // the card. Penalize the container. A printed inner frame is inset
    // further and its edge support is usually weaker, so require the
    // inner quad to score within 1.2 of the container before penalizing.
    candidates.forEach(function (outer) {
      candidates.forEach(function (inner) {
        if (outer === inner) return;
        var areaO = polygonArea(outer.corners);
        var areaI = polygonArea(inner.corners);
        if (areaO < areaI * 1.08 || areaO > areaI * 1.9) return;
        var allInside = inner.corners.every(function (c) {
          return pointInQuad(c[0], c[1], outer.corners);
        });
        if (allInside && inner.score > outer.score - 1.2) {
          // Favor the outermost plausible rectangle: printed inner frames
          // are nested inside the true border. The cost is that a sleeve
          // or toploader outer rectangle also wins, which tests measure
          // and the capture guide handles by requiring out-of-sleeve
          // capture for corner slots. Geometry alone cannot tell a print
          // border annulus from a holder annulus.
          inner.score -= 0.6;
          inner.nestedPenalty = true;
        }
      });
    });
    if (opts.prevCorners) {
      candidates.forEach(function (cand) {
        var d = 0;
        for (var i = 0; i < 4; i++) d += dist(cand.corners[i], opts.prevCorners[i]);
        cand.score += Math.max(0, 1 - (d / 4) / 30) * 1.0;
        cand.temporalBonus = true;
      });
    }
    candidates.sort(function (a, b) { return b.score - a.score; });
    var best = candidates[0];
    // Holder suspicion: a nested inner quad separated by a low-chroma
    // annulus looks like a sleeve/toploader around a card. A saturated
    // print border annulus does not trigger this. Dark or white print
    // borders also have low-chroma annuli and will abstain; that is the
    // conservative cost, manual capture remains available.
    best.holderSuspect = false;
    best.annulusChroma = null;
    for (var hi = 1; hi < candidates.length; hi++) {
      var innerC = candidates[hi];
      var areaB = polygonArea(best.corners);
      var areaI2 = polygonArea(innerC.corners);
      if (areaI2 < areaB * 0.6 || areaI2 > areaB * 0.95) continue;
      var inside = innerC.corners.every(function (c) {
        return pointInQuad(c[0], c[1], best.corners);
      });
      if (!inside) continue;
      var chromaSum = 0, chromaN = 0;
      for (var sy2 = 0; sy2 < h; sy2 += 3) {
        for (var sx2 = 0; sx2 < w; sx2 += 3) {
          if (!pointInQuad(sx2, sy2, best.corners)) continue;
          if (pointInQuad(sx2, sy2, innerC.corners)) continue;
          var pp = (sy2 * w + sx2) * 4;
          chromaSum += Math.max(rgba[pp], rgba[pp + 1], rgba[pp + 2]) -
                       Math.min(rgba[pp], rgba[pp + 1], rgba[pp + 2]);
          chromaN++;
        }
      }
      if (chromaN > 20) {
        best.annulusChroma = chromaSum / chromaN;
        if (best.annulusChroma < 45) best.holderSuspect = true;
      }
      break;
    }
    best.candidatesConsidered = candidates.length;
    best.runnerUpScore = candidates.length > 1 ? candidates[1].score : null;
    best.allCandidates = candidates;
    best.content = contentMetrics(rgba, w, h, best.corners);
    best.gray = gray; // caller may reuse for metrics; strip before storing
    return best;
  }

  // ---------- orientation, quality metrics ----------

  // Orientation from quad foreshortening. tiltX > 0 means the right edge
  // is shorter (card turned so its right side is farther / tilted left
  // toward viewer convention is documented in README; sign is relative).
  function orientation(corners) {
    var top = dist(corners[0], corners[1]);
    var right = dist(corners[1], corners[2]);
    var bottom = dist(corners[2], corners[3]);
    var left = dist(corners[3], corners[0]);
    var rollDeg = Math.atan2(corners[1][1] - corners[0][1],
                             corners[1][0] - corners[0][0]) * 180 / Math.PI;
    return {
      rollDeg: rollDeg,
      // -1..1, 0 = straight on. Magnitude grows with tilt.
      tiltX: (left - right) / Math.max(1, left + right),
      tiltY: (top - bottom) / Math.max(1, top + bottom),
      edgeLengths: { top: top, right: right, bottom: bottom, left: left }
    };
  }

  function pointInQuad(x, y, quad) {
    var inside = false;
    for (var i = 0, j = quad.length - 1; i < quad.length; j = i++) {
      var xi = quad[i][0], yi = quad[i][1];
      var xj = quad[j][0], yj = quad[j][1];
      if (((yi > y) !== (yj > y)) &&
          (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  // Blur: variance of Laplacian inside the quad (sampled). Higher = sharper.
  // Glare: fraction of in-quad samples near saturation in all channels.
  // Contrast: gray stddev inside quad. Coverage: quad area fraction.
  function qualityMetrics(rgba, gray, w, h, corners) {
    if (!corners || !gray) return null;
    var minX = Math.max(1, Math.floor(Math.min(corners[0][0], corners[1][0], corners[2][0], corners[3][0])));
    var maxX = Math.min(w - 2, Math.ceil(Math.max(corners[0][0], corners[1][0], corners[2][0], corners[3][0])));
    var minY = Math.max(1, Math.floor(Math.min(corners[0][1], corners[1][1], corners[2][1], corners[3][1])));
    var maxY = Math.min(h - 2, Math.ceil(Math.max(corners[0][1], corners[1][1], corners[2][1], corners[3][1])));
    var step = 2;
    var n = 0, lapSum = 0, lapSq = 0, graySum = 0, graySq = 0, glare = 0;
    for (var y = minY; y <= maxY; y += step) {
      for (var x = minX; x <= maxX; x += step) {
        if (!pointInQuad(x, y, corners)) continue;
        var idx = y * w + x;
        var lap = gray[idx - w] + gray[idx + w] + gray[idx - 1] + gray[idx + 1] - 4 * gray[idx];
        lapSum += lap; lapSq += lap * lap;
        graySum += gray[idx]; graySq += gray[idx] * gray[idx];
        var p = idx * 4;
        if (rgba[p] > 245 && rgba[p + 1] > 245 && rgba[p + 2] > 245) glare++;
        n++;
      }
    }
    if (!n) return { blurVariance: 0, glareFrac: 1, contrast: 0, samples: 0 };
    var lapMean = lapSum / n;
    var grayMean = graySum / n;
    return {
      blurVariance: lapSq / n - lapMean * lapMean,
      glareFrac: glare / n,
      contrast: Math.sqrt(Math.max(0, graySq / n - grayMean * grayMean)),
      samples: n
    };
  }

  // ---------- content / blankness / inner-frame checks (v3.8) ----------
  //
  // GPT stress tests showed a correctly proportioned blank gold or white
  // rectangle, and a low-contrast inner printed frame, could pass every
  // geometric gate and auto-capture. Geometry cannot tell a blank
  // rectangle from a card; print content can. These checks sample inside
  // the quad in card coordinates (bilinear u,v), 3x3 averaged to suppress
  // sensor noise:
  // - blankSuspect: interior is near-uniform (low gray std, near-zero
  //   print-edge density, almost no color diversity). All three must be
  //   low together, so a plain-ish printed card (white border, pale art,
  //   a symbol and text lines) still passes. A truly minimal card back
  //   or blank promo may abstain from auto capture; manual shutter and
  //   manual confirmation remain available. That tradeoff is deliberate:
  //   abstaining is recoverable, a false auto capture is silent bad data.
  // - innerFrameSuspect: a printed border band sits just OUTSIDE the
  //   detected quad. v3.8 required that band to be uniform (low ring
  //   std); v3.9 uses the ring-mean plateau profile instead, because
  //   subtle border texture raises ring std without moving ring means.
  //   See the profile comment in contentMetrics. Thresholds are
  //   synthetic-calibrated; real print/mat noise is unmeasured, which
  //   is one reason auto capture defaults off.
  function sampleQuad(rgba, w, h, corners, u, v) {
    var topX = corners[0][0] + (corners[1][0] - corners[0][0]) * u;
    var topY = corners[0][1] + (corners[1][1] - corners[0][1]) * u;
    var botX = corners[3][0] + (corners[2][0] - corners[3][0]) * u;
    var botY = corners[3][1] + (corners[2][1] - corners[3][1]) * u;
    var x = Math.round(topX + (botX - topX) * v);
    var y = Math.round(topY + (botY - topY) * v);
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return null;
    var acc = [0, 0, 0];
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        var p = ((y + dy) * w + (x + dx)) * 4;
        acc[0] += rgba[p]; acc[1] += rgba[p + 1]; acc[2] += rgba[p + 2];
      }
    }
    return [acc[0] / 9, acc[1] / 9, acc[2] / 9];
  }

  function ringStats(rgba, w, h, corners, inset) {
    var pts = [];
    var N = 64, i, t;
    for (i = 0; i < N; i++) {
      t = i / N;
      pts.push(sampleQuad(rgba, w, h, corners, inset + (1 - 2 * inset) * t, inset));
      pts.push(sampleQuad(rgba, w, h, corners, inset + (1 - 2 * inset) * t, 1 - inset));
      pts.push(sampleQuad(rgba, w, h, corners, inset, inset + (1 - 2 * inset) * t));
      pts.push(sampleQuad(rgba, w, h, corners, 1 - inset, inset + (1 - 2 * inset) * t));
    }
    var valid = pts.filter(function (p) { return p; });
    if (valid.length < 32) return null;
    var mean = [0, 1, 2].map(function (ch) {
      return valid.reduce(function (a, p) { return a + p[ch]; }, 0) / valid.length;
    });
    var std = Math.sqrt(valid.reduce(function (a, p) {
      return a + ((p[0] - mean[0]) * (p[0] - mean[0]) +
                  (p[1] - mean[1]) * (p[1] - mean[1]) +
                  (p[2] - mean[2]) * (p[2] - mean[2])) / 3;
    }, 0) / valid.length);
    return { mean: mean, std: std, samples: valid.length };
  }

  function colorDist(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }

  function contentMetrics(rgba, w, h, corners) {
    if (!corners) return null;
    var cols = 40, rows = 56, grid = [], flat = [];
    for (var j = 0; j < rows; j++) {
      grid.push([]);
      for (var i = 0; i < cols; i++) {
        var s = sampleQuad(rgba, w, h, corners,
          0.06 + 0.88 * i / (cols - 1), 0.06 + 0.88 * j / (rows - 1));
        grid[j].push(s);
        if (s) flat.push(s);
      }
    }
    if (flat.length < 200) return null;
    var grays = flat.map(function (p) {
      return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
    });
    var gMean = grays.reduce(function (a, b) { return a + b; }, 0) / grays.length;
    var interiorStd = Math.sqrt(grays.reduce(function (a, g) {
      return a + (g - gMean) * (g - gMean);
    }, 0) / grays.length);
    var edges = 0, pairs = 0;
    for (var y2 = 0; y2 < rows; y2++) {
      for (var x2 = 0; x2 < cols; x2++) {
        if (!grid[y2][x2]) continue;
        if (x2 < cols - 1 && grid[y2][x2 + 1]) {
          pairs++;
          if (colorDist(grid[y2][x2], grid[y2][x2 + 1]) > 24) edges++;
        }
        if (y2 < rows - 1 && grid[y2 + 1][x2]) {
          pairs++;
          if (colorDist(grid[y2][x2], grid[y2 + 1][x2]) > 24) edges++;
        }
      }
    }
    var bins = {};
    flat.forEach(function (p) {
      bins[p.map(function (v) { return Math.round(v / 32); }).join(',')] = true;
    });
    var edgeDensity = pairs ? edges / pairs : 0;
    var colorBins = Object.keys(bins).length;

    // v3.9 illumination-invariant print evidence. Raw std and color
    // bins measure total variation, so a smooth illumination gradient
    // across a blank rectangle inflates both and escapes the v3.8
    // blank check (GPT stress test). Print, unlike illumination, is
    // local structure: it differs from its own neighbourhood and
    // creates sharp adjacent-cell steps. Two measures, both computed
    // on the same grid:
    // - printEvidenceFrac: fraction of cells whose color differs by
    //   more than 18 from a local background averaged over a radius-4
    //   cell neighbourhood (centre excluded). A smooth gradient is
    //   predicted by its neighbourhood, residual near zero.
    // - normalizedEdgeDensity: adjacent-cell steps as Weber contrast
    //   (color distance / (mean luminance + 25)) above 0.14, so a
    //   multiplicative lighting ramp does not count as an edge.
    // Measured separation on synthetic variants (blank flat / gold /
    // white / gray, illumination strength 0.8-1.4, vs plain printed
    // and normal styles, flat and uneven): blank printEvidenceFrac 0,
    // normalizedEdgeDensity 0; printed 0.42-0.65 and 0.13-0.22. The
    // thresholds below sit an order of magnitude from both sides.
    // A real card with very pale or minimal print may still abstain
    // from auto capture; manual shutter remains. That is the safe
    // direction and is not tuned away here.
    var evidenceCells = 0, evidenceTotal = 0, residuals = [];
    for (var y3 = 0; y3 < rows; y3++) {
      for (var x3 = 0; x3 < cols; x3++) {
        if (!grid[y3][x3]) continue;
        var bgAcc = [0, 0, 0], bgN = 0;
        for (var dj = -4; dj <= 4; dj += 2) {
          for (var di = -4; di <= 4; di += 2) {
            if (Math.abs(dj) <= 1 && Math.abs(di) <= 1) continue;
            var jj = y3 + dj, ii = x3 + di;
            if (jj < 0 || ii < 0 || jj >= rows || ii >= cols) continue;
            if (!grid[jj][ii]) continue;
            bgAcc[0] += grid[jj][ii][0];
            bgAcc[1] += grid[jj][ii][1];
            bgAcc[2] += grid[jj][ii][2];
            bgN++;
          }
        }
        if (!bgN) continue;
        var localBg = [bgAcc[0] / bgN, bgAcc[1] / bgN, bgAcc[2] / bgN];
        var residual = colorDist(grid[y3][x3], localBg);
        residuals.push(residual);
        evidenceTotal++;
        if (residual > 18) evidenceCells++;
      }
    }
    var printEvidenceFrac = evidenceTotal ? evidenceCells / evidenceTotal : 0;
    residuals.sort(function (a, b) { return a - b; });
    var residualP90 = residuals.length
      ? residuals[Math.min(residuals.length - 1, Math.floor(0.9 * residuals.length))]
      : null;
    var weberEdges = 0;
    for (var y4 = 0; y4 < rows; y4++) {
      for (var x4 = 0; x4 < cols; x4++) {
        if (!grid[y4][x4]) continue;
        var neighbours = [];
        if (x4 < cols - 1 && grid[y4][x4 + 1]) neighbours.push(grid[y4][x4 + 1]);
        if (y4 < rows - 1 && grid[y4 + 1][x4]) neighbours.push(grid[y4 + 1][x4]);
        for (var ni = 0; ni < neighbours.length; ni++) {
          var a = grid[y4][x4], b = neighbours[ni];
          var meanLum = (0.299 * (a[0] + b[0]) + 0.587 * (a[1] + b[1]) +
            0.114 * (a[2] + b[2])) / 2;
          if (colorDist(a, b) / (meanLum + 25) > 0.14) weberEdges++;
        }
      }
    }
    var normalizedEdgeDensity = pairs ? weberEdges / pairs : 0;
    var blankSuspect =
      (interiorStd < 8 && edgeDensity < 0.01 && colorBins <= 4) ||
      (printEvidenceFrac < 0.02 && normalizedEdgeDensity < 0.01);

    // v3.9 inner-frame check by ring-mean profile, not ring uniformity.
    // GPT stress test: subtle texture in a dark border raises ring std
    // past the v3.8 uniformity threshold while the border is still a
    // printed band outside the detected quad. Texture changes ring
    // variance, not ring means. A printed border band is a plateau in
    // ring-mean space: near rings (-0.025, -0.035) agree with each
    // other, far rings (-0.07, -0.10, already mat) agree with each
    // other, and the two plateaus step apart. On a true outer border
    // near and far rings are both mat and there is no step. A shadow
    // band or two-tone mat can mimic the step and will abstain; that
    // is safe for auto capture and manual capture is unaffected.
    var near1 = ringStats(rgba, w, h, corners, -0.025);
    var near2 = ringStats(rgba, w, h, corners, -0.035);
    var far = ringStats(rgba, w, h, corners, -0.07);
    var far2 = ringStats(rgba, w, h, corners, -0.10);
    var inside = ringStats(rgba, w, h, corners, 0.015);
    var outerBandStep = null, nearRingStd = null;
    var nearPlateauDist = null, farPlateauDist = null;
    var innerFrameSuspect = false;
    if (near1 && near2 && far) {
      nearRingStd = Math.max(near1.std, near2.std);
      var nearMean = [0, 1, 2].map(function (ch) {
        return (near1.mean[ch] + near2.mean[ch]) / 2;
      });
      var farMean = far2 ? [0, 1, 2].map(function (ch) {
        return (far.mean[ch] + far2.mean[ch]) / 2;
      }) : far.mean;
      outerBandStep = colorDist(nearMean, farMean);
      nearPlateauDist = colorDist(near1.mean, near2.mean);
      farPlateauDist = far2 ? colorDist(far.mean, far2.mean) : 0;
      innerFrameSuspect = !blankSuspect &&
        outerBandStep > 3.5 &&
        nearPlateauDist < Math.min(3, outerBandStep * 0.5) &&
        farPlateauDist < Math.min(3, outerBandStep * 0.5) &&
        (!inside || colorDist(nearMean, inside.mean) > 12);
    }
    return {
      interiorStd: interiorStd,
      printEdgeDensity: edgeDensity,
      colorBins: colorBins,
      printEvidenceFrac: printEvidenceFrac,
      normalizedEdgeDensity: normalizedEdgeDensity,
      residualP90: residualP90,
      blankSuspect: blankSuspect,
      innerFrameSuspect: innerFrameSuspect,
      nearOutsideRingStd: nearRingStd,
      outerBandStep: outerBandStep,
      nearPlateauDist: nearPlateauDist,
      farPlateauDist: farPlateauDist,
      samples: flat.length
    };
  }

  // ---------- temporal tracker ----------

  // Exponential smoothing plus jitter estimate. Jitter is RMS frame to
  // frame movement of raw corners, in pixels at detection resolution.
  function Tracker(alpha, windowSize) {
    this.alpha = alpha || 0.45;
    this.windowSize = windowSize || 12;
    this.smoothed = null;
    this.prevRaw = null;
    this.moves = [];
    this.misses = 0;
  }
  Tracker.prototype.update = function (corners) {
    if (!corners) {
      // Tracking loss: never expose stale corners as current. Smoothed
      // state is kept briefly only as a re-acquisition prior
      // (staleCorners), so overlays and gates clear immediately instead
      // of drawing last frame's quad over a scene with no card.
      this.misses++;
      if (this.misses > 8) { this.smoothed = null; this.prevRaw = null; this.moves = []; }
      return {
        corners: null, jitterPx: null, tracked: false,
        misses: this.misses, staleCorners: this.smoothed
      };
    }
    this.misses = 0;
    if (this.prevRaw) {
      var sum = 0;
      for (var i = 0; i < 4; i++) {
        var d = dist(corners[i], this.prevRaw[i]);
        sum += d * d;
      }
      this.moves.push(Math.sqrt(sum / 4));
      if (this.moves.length > this.windowSize) this.moves.shift();
    }
    this.prevRaw = corners.map(function (c) { return [c[0], c[1]]; });
    if (!this.smoothed) {
      this.smoothed = corners.map(function (c) { return [c[0], c[1]]; });
    } else {
      // Reject a single wild jump (false quad) instead of snapping to it.
      var jump = 0;
      for (var j = 0; j < 4; j++) jump += dist(corners[j], this.smoothed[j]);
      jump /= 4;
      var a = jump > 40 ? 0.12 : this.alpha;
      for (var k = 0; k < 4; k++) {
        this.smoothed[k][0] += a * (corners[k][0] - this.smoothed[k][0]);
        this.smoothed[k][1] += a * (corners[k][1] - this.smoothed[k][1]);
      }
    }
    return { corners: this.smoothed, jitterPx: this.jitter(), tracked: true };
  };
  Tracker.prototype.jitter = function () {
    if (!this.moves.length) return null;
    var s = 0;
    for (var i = 0; i < this.moves.length; i++) s += this.moves[i] * this.moves[i];
    return Math.sqrt(s / this.moves.length);
  };
  Tracker.prototype.reset = function () {
    this.smoothed = null; this.prevRaw = null; this.moves = []; this.misses = 0;
  };

  // ---------- guided slots ----------

  // 10-slot sequence matching GPT v0.1: 5 views per side.
  // Sign convention: tiltX > 0 means left edge longer (left edge toward
  // camera), tiltY > 0 means top edge longer (top toward camera).
  var SLOTS = [];
  ['front', 'back'].forEach(function (side) {
    SLOTS.push(
      { id: side + '-straight', side: side, key: 'straight', label: side + ' straight on', tiltX: 0, tiltY: 0, tol: 0.045 },
      { id: side + '-left', side: side, key: 'left', label: side + ' left tilt', tiltX: 0.10, tiltY: 0, tol: 0.05 },
      { id: side + '-right', side: side, key: 'right', label: side + ' right tilt', tiltX: -0.10, tiltY: 0, tol: 0.05 },
      { id: side + '-top', side: side, key: 'top', label: side + ' top tilt', tiltX: 0, tiltY: 0.10, tol: 0.05 },
      { id: side + '-bottom', side: side, key: 'bottom', label: side + ' bottom tilt', tiltX: 0, tiltY: -0.10, tol: 0.05 }
    );
  });

  // Pure slot gate, shared by app and tests. Thresholds are starting
  // points to calibrate on real cards, not validated values.
  function slotGate(slot, orient, quality, jitterPx, opts) {
    opts = opts || {};
    var maxJitter = opts.maxJitterPx != null ? opts.maxJitterPx : 4.0;
    var minBlur = opts.minBlurVariance != null ? opts.minBlurVariance : 60;
    var maxGlare = opts.maxGlareFrac != null ? opts.maxGlareFrac : 0.06;
    var reasons = [];
    if (!orient) reasons.push('no card detected');
    else {
      if (Math.abs(orient.tiltX - slot.tiltX) > slot.tol) reasons.push('tilt X not in slot window');
      if (Math.abs(orient.tiltY - slot.tiltY) > slot.tol) reasons.push('tilt Y not in slot window');
      if (Math.abs(orient.rollDeg) > 12) reasons.push('card rotated too far');
    }
    if (jitterPx == null || jitterPx > maxJitter) reasons.push('not stable yet');
    if (!quality || quality.blurVariance < minBlur) reasons.push('too blurry');
    if (quality && quality.glareFrac > maxGlare) reasons.push('too much glare');
    return { pass: reasons.length === 0, reasons: reasons };
  }

  // Reliability gate for auto capture. Returns abstain state with reasons
  // when detection cannot be trusted, even if a quad was found. Thresholds
  // are synthetic-calibrated starting points, not real-card values.
  function assessReliability(detection, jitterPx, quality, content) {
    var reasons = [];
    if (!detection) reasons.push('no detection');
    else {
      if (detection.holderSuspect) reasons.push('possible sleeve or holder rectangle');
      if (detection.score < 4.6) reasons.push('low detection score');
      if (detection.edgeSupport < 35) reasons.push('weak card edge support');
      if (detection.areaFrac < 0.08 || detection.areaFrac > 0.75) {
        reasons.push('card coverage outside guided range');
      }
      var c = content || detection.content;
      if (!c) reasons.push('card content not checked');
      else {
        if (c.blankSuspect) {
          reasons.push('blank or near-uniform rectangle, no print content detected');
        }
        if (c.innerFrameSuspect) {
          reasons.push('possible inner printed frame, outer border may be outside detected quad');
        }
      }
    }
    if (jitterPx == null || jitterPx > 4.0) reasons.push('corner jitter too high');
    if (!quality || quality.blurVariance < 60) reasons.push('too blurry');
    if (quality && quality.glareFrac > 0.06) reasons.push('too much glare');
    return {
      reliable: reasons.length === 0,
      state: reasons.length === 0 ? 'track' : 'abstain',
      reasons: reasons
    };
  }

  // ---------- perspective warp (derivative image only) ----------

  function solveHomography(src, dst) {
    // 8x8 linear system, Gaussian elimination with partial pivoting.
    var A = [], b = [], i;
    for (i = 0; i < 4; i++) {
      var x = src[i][0], y = src[i][1], u = dst[i][0], v = dst[i][1];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    var n = 8;
    for (var col = 0; col < n; col++) {
      var piv = col;
      for (var r = col + 1; r < n; r++) {
        if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
      }
      if (Math.abs(A[piv][col]) < 1e-12) return null;
      var tA = A[col]; A[col] = A[piv]; A[piv] = tA;
      var tb = b[col]; b[col] = b[piv]; b[piv] = tb;
      for (var r2 = 0; r2 < n; r2++) {
        if (r2 === col) continue;
        var f = A[r2][col] / A[col][col];
        for (var c2 = col; c2 < n; c2++) A[r2][c2] -= f * A[col][c2];
        b[r2] -= f * b[col];
      }
    }
    var hvec = [];
    for (i = 0; i < n; i++) hvec.push(b[i] / A[i][i]);
    hvec.push(1);
    return hvec;
  }

  // Warp quad region to outW x outH RGBA. This is a derivative for
  // analysis; the original frame must be preserved separately.
  function warpQuad(rgba, w, h, corners, outW, outH) {
    var dst = [[0, 0], [outW - 1, 0], [outW - 1, outH - 1], [0, outH - 1]];
    var H = solveHomography(dst, corners); // output -> source
    if (!H) return null;
    var out = new Uint8ClampedArray(outW * outH * 4);
    for (var y = 0; y < outH; y++) {
      for (var x = 0; x < outW; x++) {
        var den = H[6] * x + H[7] * y + H[8];
        var sx = (H[0] * x + H[1] * y + H[2]) / den;
        var sy = (H[3] * x + H[4] * y + H[5]) / den;
        var o = (y * outW + x) * 4;
        if (sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1) {
          out[o + 3] = 255;
          continue;
        }
        var x0 = Math.floor(sx), y0 = Math.floor(sy);
        var x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
        var fx = sx - x0, fy = sy - y0;
        for (var ch = 0; ch < 4; ch++) {
          var v00 = rgba[(y0 * w + x0) * 4 + ch];
          var v10 = rgba[(y0 * w + x1) * 4 + ch];
          var v01 = rgba[(y1 * w + x0) * 4 + ch];
          var v11 = rgba[(y1 * w + x1) * 4 + ch];
          out[o + ch] = v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) +
                        v01 * (1 - fx) * fy + v11 * fx * fy;
        }
      }
    }
    return out;
  }

  // ---------- stored ZIP (shared by app export and Node e2e test) ----------
  var crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
    }
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  // entries: [{name, bytes:Uint8Array}]. Returns Uint8Array ZIP (stored,
  // no compression). Browser wraps it in a Blob; Node tests parse it back.
  function zipStoredBytes(entries) {
    var encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    function encodeName(name) {
      if (encoder) return encoder.encode(name);
      var out = new Uint8Array(name.length);
      for (var i = 0; i < name.length; i++) out[i] = name.charCodeAt(i) & 255;
      return out;
    }
    var parts = [], central = [], offset = 0, centralSize = 0;
    entries.forEach(function (entry) {
      var nm = encodeName(entry.name), bytes = entry.bytes, crc = crc32(bytes);
      var lh = new Uint8Array(30 + nm.length), l = new DataView(lh.buffer);
      l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true);
      l.setUint16(6, 0x800, true); l.setUint32(14, crc, true);
      l.setUint32(18, bytes.length, true); l.setUint32(22, bytes.length, true);
      l.setUint16(26, nm.length, true); lh.set(nm, 30);
      parts.push(lh, bytes);
      var ch = new Uint8Array(46 + nm.length), c = new DataView(ch.buffer);
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true);
      c.setUint16(6, 20, true); c.setUint16(8, 0x800, true);
      c.setUint32(16, crc, true); c.setUint32(20, bytes.length, true);
      c.setUint32(24, bytes.length, true); c.setUint16(28, nm.length, true);
      c.setUint32(42, offset, true); ch.set(nm, 46);
      central.push(ch); centralSize += ch.length;
      offset += lh.length + bytes.length;
    });
    var end = new Uint8Array(22), e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true);
    e.setUint32(12, centralSize, true); e.setUint32(16, offset, true);
    var all = parts.concat(central, [end]);
    var total = all.reduce(function (a, p) { return a + p.length; }, 0);
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }

  // ---------- capture transaction lock (v3.9) ----------
  //
  // GPT review found an async risk: capture encodes and rectifies
  // asynchronously, and the pending frame read its slot from mutable
  // UI state at completion time. Changing scan position during that
  // window could assign the capture to the wrong slot, and overlapping
  // captures (double tap, auto firing during a manual capture, import
  // during capture) could interleave pending-frame state.
  //
  // The lock makes capture a transaction:
  // - tryBegin captures slotId and source into a frozen token at
  //   transaction start. Completion code must use token.slotId, never
  //   current UI state, so later navigation cannot misassign it.
  // - While a transaction is active, tryBegin returns null. Callers
  //   block (drop) the overlapping attempt and say so; nothing queues
  //   silently, because a queued capture would photograph a later,
  //   unguided moment under an earlier slot label.
  // - end(token) only releases for the owning token, so a stale
  //   completion cannot unlock a newer transaction.
  function CaptureLock() {
    this.active = null;
    this.nextId = 1;
    this.blockedAttempts = 0;
  }
  CaptureLock.prototype.tryBegin = function (meta) {
    meta = meta || {};
    if (this.active) { this.blockedAttempts++; return null; }
    var token = Object.freeze({
      transactionId: this.nextId++,
      slotId: meta.slotId || null,
      source: meta.source || 'manual',
      startedAt: meta.startedAt || null
    });
    this.active = token;
    return token;
  };
  CaptureLock.prototype.end = function (token) {
    if (!token || this.active !== token) return false;
    this.active = null;
    return true;
  };
  CaptureLock.prototype.isBusy = function () { return !!this.active; };


  // ---- telemetry + annotated repeatability (v4 corrections) ----
  // Snapshot track settings BEFORE stop(): after stop, getSettings may
  // return {} / throw on some browsers, losing pilot device telemetry.
  function snapshotTrackSettings(track) {
    if (!track || typeof track.getSettings !== 'function') return null;
    try { var s = track.getSettings(); return s ? JSON.parse(JSON.stringify(s)) : null; }
    catch (e) { return null; }
  }
  // Performance samples are per-card/session. reset() must be called on
  // new session so one card's detect ms / fps never leak into the next.
  function PerfTracker() { this.reset(); }
  PerfTracker.prototype.reset = function () {
    this.detectMsSamples = []; this.loopFrames = 0;
    this.loopStartMs = null; this.lastFps = null;
  };
  PerfTracker.prototype.recordDetect = function (ms) {
    this.detectMsSamples.push(ms);
    if (this.detectMsSamples.length > 600) this.detectMsSamples.shift();
  };
  PerfTracker.prototype.recordLoopFrame = function (now) {
    if (this.loopStartMs == null) this.loopStartMs = now;
    this.loopFrames++;
    var elapsed = now - this.loopStartMs;
    if (elapsed >= 1000) {
      this.lastFps = Math.round(this.loopFrames * 1000 / elapsed * 10) / 10;
      this.loopFrames = 0; this.loopStartMs = now;
    }
    return this.lastFps;
  };
  PerfTracker.prototype.summary = function () {
    var s = this.detectMsSamples.slice().sort(function (a, b) { return a - b; });
    var mean = s.length ? s.reduce(function (a, b) { return a + b; }, 0) / s.length : null;
    return {
      detect_ms_mean: mean != null ? Math.round(mean * 10) / 10 : null,
      detect_ms_p95: s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(0.95 * s.length))] * 10) / 10 : null,
      detect_samples: s.length, live_loop_fps_last: this.lastFps
    };
  };
  function _stats(vals) {
    if (!vals.length) return null;
    var s = vals.slice().sort(function (a, b) { return a - b; });
    var pct = function (q) { return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
    var r = function (v) { return Math.round(v * 10000) / 10000; };
    return { mean: r(vals.reduce(function (a, b) { return a + b; }, 0) / vals.length),
      median: r(pct(0.5)), p95: r(pct(0.95)), max: r(Math.max.apply(null, vals)), n: vals.length };
  }
  // Repeatability vs INDEPENDENTLY ANNOTATED corners, per capture.
  // Card is repositioned between repeats, so absolute detected coords
  // measure placement, not detector repeatability. Residual =
  // detected - annotated for the SAME capture, normalized by annotated
  // card width (mean top/bottom edge). Repeatability = spread (std)
  // of normalized residuals across repeats, per corner; bias = mean.
  // captures: [{id, detected:[[x,y]x4]|null, annotated:[[x,y]x4]}]
  // corners order TL TR BR BL, same coordinate space per capture.
  function analyzeAnnotatedRepeatability(captures) {
    var perCapture = [], allErrPx = [], allErrNorm = [], undetected = 0;
    var residuals = [[], [], [], []]; // per corner [dxNorm, dyNorm] list
    captures.forEach(function (cap) {
      if (!cap.detected) { undetected++; perCapture.push({ id: cap.id, detected: false }); return; }
      var a = cap.annotated;
      var topW = Math.hypot(a[1][0] - a[0][0], a[1][1] - a[0][1]);
      var botW = Math.hypot(a[2][0] - a[3][0], a[2][1] - a[3][1]);
      var cardW = (topW + botW) / 2;
      var errs = cap.detected.map(function (c, i) {
        var dx = c[0] - a[i][0], dy = c[1] - a[i][1];
        residuals[i].push([dx / cardW, dy / cardW]);
        return Math.hypot(dx, dy);
      });
      errs.forEach(function (e) { allErrPx.push(e); allErrNorm.push(e / cardW); });
      perCapture.push({ id: cap.id, detected: true, card_width_px: Math.round(cardW * 10) / 10,
        corner_err_px: errs.map(function (e) { return Math.round(e * 100) / 100; }),
        mean_err_px: Math.round(errs.reduce(function (x, y) { return x + y; }, 0) / 4 * 100) / 100,
        mean_err_frac_card_width: Math.round(errs.reduce(function (x, y) { return x + y; }, 0) / 4 / cardW * 10000) / 10000 });
    });
    var perCorner = residuals.map(function (list, i) {
      if (list.length < 2) return { corner: ['TL','TR','BR','BL'][i], repeats: list.length, bias_frac: null, repeatability_std_frac: null };
      var mx = list.reduce(function (s, v) { return s + v[0]; }, 0) / list.length;
      var my = list.reduce(function (s, v) { return s + v[1]; }, 0) / list.length;
      var vx = list.reduce(function (s, v) { return s + (v[0] - mx) * (v[0] - mx); }, 0) / (list.length - 1);
      var vy = list.reduce(function (s, v) { return s + (v[1] - my) * (v[1] - my); }, 0) / (list.length - 1);
      var r = function (v) { return Math.round(v * 10000) / 10000; };
      return { corner: ['TL','TR','BR','BL'][i], repeats: list.length,
        bias_frac: [r(mx), r(my)],
        repeatability_std_frac: [r(Math.sqrt(vx)), r(Math.sqrt(vy))],
        repeatability_std_magnitude_frac: r(Math.hypot(Math.sqrt(vx), Math.sqrt(vy))) };
    });
    return { method: 'per-capture detected-minus-annotated residuals normalized by annotated card width; placement variance excluded by construction',
      captures: captures.length, detected: captures.length - undetected, undetected: undetected,
      per_capture: perCapture, corner_error_px: _stats(allErrPx),
      corner_error_frac_card_width: _stats(allErrNorm), per_corner_repeatability: perCorner };
  }

  var api = {
    CARD_ASPECT: CARD_ASPECT,
    CaptureLock: CaptureLock,
    rgbaToGray: rgbaToGray,
    boxBlur: boxBlur,
    otsuThreshold: otsuThreshold,
    convexHull: convexHull,
    approxQuad: approxQuad,
    orderCorners: orderCorners,
    polygonArea: polygonArea,
    detectCard: detectCard,
    orientation: orientation,
    qualityMetrics: qualityMetrics,
    pointInQuad: pointInQuad,
    Tracker: Tracker,
    SLOTS: SLOTS,
    slotGate: slotGate,
    assessReliability: assessReliability,
    contentMetrics: contentMetrics,
    warpQuad: warpQuad,
    solveHomography: solveHomography,
    crc32: crc32,
    zipStoredBytes: zipStoredBytes,
    snapshotTrackSettings: snapshotTrackSettings,
    PerfTracker: PerfTracker,
    analyzeAnnotatedRepeatability: analyzeAnnotatedRepeatability
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ScannerCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
