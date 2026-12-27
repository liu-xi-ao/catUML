/*
 * PNG / ICO 的最小实现：8-bit、非隔行、灰度 / RGB / RGBA，不引图像库。
 * update-icons.mjs（应用图标）与 kind-icons.mjs（.xiao 按图种分图标）共用这一份。
 */

import zlib from 'node:zlib';

/** 圆角半径占边长的比例（0.22 ≈ Win11 squircle 观感） */
export const RADIUS_RATIO = 0.22;

/* ---- 缩放：预乘 alpha 的盒式滤波，避免白边 ---- */

/**
 * 把源图的一块矩形缩到目标尺寸
 * @param src 源 RGBA @param sw 源宽 @param sh 源高
 * @param box 取景框 { x, y, w, h }（可越界，越界部分按全透明算）
 * @param dw 目标宽 @param dh 目标高
 * @returns 目标 RGBA
 */
export function resampleRegion(src, sw, sh, box, dw, dh) {
    const out = new Uint8Array(dw * dh * 4);
    const sx = box.w / dw, sy = box.h / dh;

    for (let dy = 0; dy < dh; dy++) {
        const y0 = box.y + dy * sy, y1 = y0 + sy;
        for (let dx = 0; dx < dw; dx++) {
            const x0 = box.x + dx * sx, x1 = x0 + sx;
            let r = 0, g = 0, b = 0, a = 0, area = 0;

            const firstRow = Math.max(Math.floor(y0), 0), lastRow = Math.min(Math.ceil(y1), sh);
            const firstCol = Math.max(Math.floor(x0), 0), lastCol = Math.min(Math.ceil(x1), sw);
            for (let y = firstRow; y < lastRow; y++) {
                const wy = Math.min(y1, y + 1) - Math.max(y0, y);
                for (let x = firstCol; x < lastCol; x++) {
                    const wgt = (Math.min(x1, x + 1) - Math.max(x0, x)) * wy;
                    const at = (y * sw + x) * 4;
                    const alpha = src[at + 3] / 255;
                    r += src[at] * alpha * wgt;
                    g += src[at + 1] * alpha * wgt;
                    b += src[at + 2] * alpha * wgt;
                    a += alpha * wgt;
                    area += wgt;
                }
            }

            const at = (dy * dw + dx) * 4;
            if (a > 0) {
                out[at] = Math.round(r / a);
                out[at + 1] = Math.round(g / a);
                out[at + 2] = Math.round(b / a);
            }
            out[at + 3] = area > 0 ? Math.round((a / area) * 255) : 0;
        }
    }
    return out;
}

/**
 * 整图缩到目标尺寸
 * @param src 源 RGBA @returns 目标 RGBA
 */
export function resample(src, sw, sh, dw, dh) {
    return resampleRegion(src, sw, sh, { x: 0, y: 0, w: sw, h: sh }, dw, dh);
}

/**
 * 取内容的不透明外框（供裁掉四周空白）
 * @param src RGBA @param threshold 算作「有内容」的 alpha 门槛
 * @returns { x, y, w, h }；整张全透明时返回整张
 */
export function alphaBox(src, sw, sh, threshold = 8) {
    let minX = sw, minY = sh, maxX = -1, maxY = -1;
    for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
            if (src[(y * sw + x) * 4 + 3] <= threshold) continue;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
    }
    return maxX < 0 ? { x: 0, y: 0, w: sw, h: sh } : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** 就地把四角做成透明圆角（覆盖度乘进 alpha，抗锯齿） */
export function roundCorners(rgba, size) {
    const radius = Math.round(size * RADIUS_RATIO);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const at = (y * size + x) * 4 + 3;
            rgba[at] = Math.round(rgba[at] * roundedCoverage(x, y, size, radius));
        }
    }
}

/**
 * 像素中心到圆角矩形的带符号距离 → 覆盖度
 * @returns 0..1。最后必须减 r：少了这一步，内框以外的直边区全被算成“外面”
 */
function roundedCoverage(x, y, w, r) {
    const px = x + 0.5 - w / 2;
    const py = y + 0.5 - w / 2;
    const qx = Math.abs(px) - (w / 2 - r);
    const qy = Math.abs(py) - (w / 2 - r);
    const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    return Math.min(1, Math.max(0, 0.5 - dist));
}

/* ---- PNG 编解码 ---- */

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

/**
 * 解一张 PNG
 * @returns { width, height, rgba }
 */
export function decodePng(buf) {
    if (buf.readUInt32BE(0) !== 0x89504E47) throw new Error('不是 PNG');
    let at = 8;
    let width = 0, height = 0, channels = 0;
    const idats = [];
    while (at < buf.length) {
        const len = buf.readUInt32BE(at);
        const type = buf.toString('ascii', at + 4, at + 8);
        const data = buf.subarray(at + 8, at + 8 + len);
        if (type === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            if (data[8] !== 8) throw new Error('只认 8-bit');
            if (data[12] !== 0) throw new Error('不认隔行 PNG');
            channels = data[9] === 6 ? 4 : data[9] === 2 ? 3 : data[9] === 0 ? 1 : 0;
            if (channels === 0) throw new Error('只认灰度 / RGB / RGBA');
        } else if (type === 'IDAT') {
            idats.push(data);
        } else if (type === 'IEND') {
            break;
        }
        at += 12 + len;
    }

    const raw = zlib.inflateSync(Buffer.concat(idats));
    const stride = width * channels;
    const rgba = new Uint8Array(width * height * 4);
    const prev = new Uint8Array(stride);
    let src = 0;
    for (let y = 0; y < height; y++) {
        const filter = raw[src++];
        const row = new Uint8Array(stride);
        for (let i = 0; i < stride; i++) {
            const value = raw[src + i];
            const left = i >= channels ? row[i - channels] : 0;
            const up = prev[i];
            const ul = i >= channels ? prev[i - channels] : 0;
            row[i] = filter === 1 ? value + left
                : filter === 2 ? value + up
                : filter === 3 ? value + ((left + up) >> 1)
                : filter === 4 ? value + paeth(left, up, ul)
                : value;
        }
        src += stride;
        prev.set(row);
        for (let x = 0; x < width; x++) {
            const di = (y * width + x) * 4;
            const gray = row[x * channels];
            rgba[di] = gray;
            rgba[di + 1] = channels === 1 ? gray : row[x * channels + 1];
            rgba[di + 2] = channels === 1 ? gray : row[x * channels + 2];
            rgba[di + 3] = channels === 4 ? row[x * channels + 3] : 255;
        }
    }
    return { width, height, rgba };
}

function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** @returns PNG 字节（RGBA、filter 0） */
export function encodePng(width, height, rgba) {
    const stride = width * 4;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
        raw[y * (stride + 1)] = 0;   /* filter 0：编码端不挑，解码端全支持 */
        Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride)
            .copy(raw, y * (stride + 1) + 1);
    }
    return Buffer.concat([
        PNG_SIG,
        chunk('IHDR', ihdr(width, height)),
        chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

function ihdr(width, height) {
    const out = Buffer.alloc(13);
    out.writeUInt32BE(width, 0);
    out.writeUInt32BE(height, 4);
    out[8] = 8;    /* bit depth */
    out[9] = 6;    /* RGBA */
    return out;
}

function chunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}

let CRC_TABLE = null;
function crc32(buf) {
    if (!CRC_TABLE) {
        CRC_TABLE = new Int32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            CRC_TABLE[n] = c;
        }
    }
    let c = 0xFFFFFFFF;
    for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

/* ---- ICO：PNG 直嵌（Vista 起支持，tauri 生成的 ico 也是这个做法） ---- */

/** @param entries [{ size, png }] @returns ico 字节 */
export function buildIco(entries) {
    const header = Buffer.alloc(6);
    header.writeUInt16LE(1, 2);                       /* type: icon */
    header.writeUInt16LE(entries.length, 4);
    const dir = Buffer.alloc(16 * entries.length);
    const blobs = [];
    let offset = header.length + dir.length;
    entries.forEach((entry, i) => {
        const at = i * 16;
        dir[at] = entry.size >= 256 ? 0 : entry.size;  /* 0 表示 256 */
        dir[at + 1] = entry.size >= 256 ? 0 : entry.size;
        dir.writeUInt16LE(1, at + 4);                  /* planes */
        dir.writeUInt16LE(32, at + 6);                 /* bpp */
        dir.writeUInt32LE(entry.png.length, at + 8);
        dir.writeUInt32LE(offset, at + 12);
        offset += entry.png.length;
        blobs.push(entry.png);
    });
    return Buffer.concat([header, dir, ...blobs]);
}
