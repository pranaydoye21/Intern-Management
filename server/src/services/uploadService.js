import fs from 'node:fs/promises';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

const ALLOWED_MIMES = new Map([
  ['application/pdf', 'pdf'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

const EXT_TO_CONTENT_TYPE = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function assertSafeUploadPath(dataService, targetPath) {
  const uploadsRoot = path.resolve(dataService.store.baseDir, 'uploads');
  const resolved = path.resolve(targetPath);
  if (resolved !== uploadsRoot && !resolved.startsWith(`${uploadsRoot}${path.sep}`)) {
    throw Object.assign(new Error('Invalid upload path traversal detected'), {
      status: 400,
      code: 'PATH_TRAVERSAL',
    });
  }
  return resolved;
}

async function reencodeImageStripPayloads(buffer, ext) {
  const pipeline = sharp(buffer, { failOn: 'error', limitInputPixels: 25_000_000 }).rotate();
  if (ext === 'png') {
    return pipeline.png({ compressionLevel: 9 }).toBuffer();
  }
  if (ext === 'webp') {
    return pipeline.webp({ quality: 82 }).toBuffer();
  }
  return pipeline.jpeg({ quality: 84, mozjpeg: true }).toBuffer();
}

async function detectRealType(buffer) {
  const ft = await fileTypeFromBuffer(buffer);
  if (ft && ALLOWED_MIMES.has(ft.mime)) {
    return { mime: ft.mime, ext: ALLOWED_MIMES.get(ft.mime) };
  }
  // Handle PDF files with leading whitespace before %PDF-
  const head = buffer.subarray(0, 32).toString('latin1');
  if (head.includes('%PDF-')) {
    return { mime: 'application/pdf', ext: 'pdf' };
  }
  return null;
}

async function mergeImagesToPdf(imageItems) {
  const pdfDoc = await PDFDocument.create();
  for (const { buffer, mime } of imageItems) {
    let embedded;
    if (mime === 'image/png') {
      const cleanPng = await sharp(buffer, { failOn: 'error', limitInputPixels: 25_000_000 })
        .rotate()
        .png({ compressionLevel: 9 })
        .toBuffer();
      embedded = await pdfDoc.embedPng(cleanPng);
    } else {
      const cleanJpg = await sharp(buffer, { failOn: 'error', limitInputPixels: 25_000_000 })
        .rotate()
        .jpeg({ quality: 84, mozjpeg: true })
        .toBuffer();
      embedded = await pdfDoc.embedJpg(cleanJpg);
    }
    const { width, height } = embedded.scale(1);
    const page = pdfDoc.addPage([width, height]);
    page.drawImage(embedded, { x: 0, y: 0, width, height });
  }
  const bytes = await pdfDoc.save({ useObjectStreams: true });
  return Buffer.from(bytes);
}

/**
 * Validate magic bytes, enforce task allowedType and size limits, merge multi-images to 1 PDF,
 * remove previous student upload file if any, and atomically write /data/uploads/<taskId>/<studentKey>.<ext>.
 */
export async function processAndSaveSubmissionUpload(dataService, { task, studentKey, files }) {
  if (!Array.isArray(files) || files.length === 0) {
    throw Object.assign(new Error('Please select a PDF or image file to upload'), { status: 400 });
  }
  if (files.length > 3) {
    throw Object.assign(new Error('Maximum 3 images allowed per submission'), { status: 400 });
  }

  const settings = await dataService.getSettings();
  const maxPdfMB = Number(task.maxFileSizeMB || settings.storage?.maxPdfMB || 2);
  const maxPdfBytes = Math.round(maxPdfMB * 1024 * 1024);
  const maxSingleImageBytes = 3 * 1024 * 1024; // client compresses to < 300 KB; 3 MB hard server safety cap

  const detected = [];
  for (const file of files) {
    if (!file.buffer || file.buffer.length === 0) {
      throw Object.assign(new Error('Uploaded file is empty'), { status: 400 });
    }
    const real = await detectRealType(file.buffer);
    if (!real) {
      throw Object.assign(
        new Error('Invalid file type detected by magic bytes. Only PDF, JPG, PNG, and WEBP files are allowed.'),
        { status: 400 }
      );
    }
    detected.push({ buffer: file.buffer, ...real });
  }

  const hasPdf = detected.some((d) => d.mime === 'application/pdf');
  const hasImage = detected.some((d) => d.mime.startsWith('image/'));

  if (hasPdf && detected.length > 1) {
    throw Object.assign(new Error('Upload either 1 PDF file OR up to 3 images (not mixed).'), {
      status: 400,
    });
  }
  if (task.allowedType === 'pdf' && hasImage) {
    throw Object.assign(new Error('This task requires a PDF file only.'), { status: 400 });
  }
  if (task.allowedType === 'image' && hasPdf) {
    throw Object.assign(new Error('This task requires image file(s) (JPG/PNG/WEBP) only.'), {
      status: 400,
    });
  }

  let finalBuffer;
  let finalExt;

  if (hasPdf) {
    const pdfItem = detected[0];
    if (pdfItem.buffer.length > maxPdfBytes) {
      const actualMB = (pdfItem.buffer.length / (1024 * 1024)).toFixed(2);
      throw Object.assign(
        new Error(
          `PDF exceeds ${maxPdfMB} MB limit (${actualMB} MB). Tip: compress your PDF using Smallpdf or iLovePDF before uploading.`
        ),
        { status: 400, code: 'PDF_TOO_LARGE' }
      );
    }
    finalBuffer = pdfItem.buffer;
    finalExt = 'pdf';
  } else if (detected.length === 1) {
    const img = detected[0];
    if (img.buffer.length > maxSingleImageBytes) {
      throw Object.assign(
        new Error('Image exceeds maximum upload size. Please use a compressed JPG/PNG/WEBP under 3 MB.'),
        { status: 400 }
      );
    }
    try {
      finalBuffer = await reencodeImageStripPayloads(img.buffer, img.ext);
    } catch {
      throw Object.assign(
        new Error('Invalid or corrupted image file. Please upload a valid JPG, PNG, or WEBP image.'),
        { status: 400 }
      );
    }
    finalExt = img.ext;
  } else {
    // 2 or 3 images -> re-encode and merge into ONE compressed PDF using pdf-lib
    for (const img of detected) {
      if (img.buffer.length > maxSingleImageBytes) {
        throw Object.assign(new Error('One of the uploaded images exceeds size limits.'), { status: 400 });
      }
    }
    finalBuffer = await mergeImagesToPdf(detected);
    if (finalBuffer.length > maxPdfBytes * 2) {
      throw Object.assign(
        new Error('Combined PDF is too large. Please upload smaller compressed images.'),
        { status: 400 }
      );
    }
    finalExt = 'pdf';
  }

  const taskDir = assertSafeUploadPath(dataService, dataService.uploadsTaskDir(task.id));
  await fs.mkdir(taskDir, { recursive: true });

  const fileName = `${Number(studentKey)}.${finalExt}`;
  const targetPath = assertSafeUploadPath(dataService, path.join(taskDir, fileName));
  const tmpPath = assertSafeUploadPath(dataService, `${targetPath}.${process.pid}.${Date.now()}.tmp`);

  // Write atomically first, then delete any previous <studentKey>.* file with a different extension
  await fs.writeFile(tmpPath, finalBuffer);
  await fs.rename(tmpPath, targetPath);

  const existingFiles = await fs.readdir(taskDir).catch(() => []);
  for (const existing of existingFiles) {
    if (existing !== fileName && existing.startsWith(`${Number(studentKey)}.`)) {
      await fs.unlink(path.join(taskDir, existing)).catch(() => {});
    }
  }

  return {
    fileName,
    sizeKB: Math.max(1, Math.round(finalBuffer.length / 1024)),
  };
}

export async function resolveSubmissionFile(dataService, taskId, studentKey) {
  const sub = await dataService.getStudentSubmission(taskId, studentKey);
  if (!sub) {
    throw Object.assign(new Error('Submission not found'), { status: 404 });
  }
  if (!sub.fileName) {
    throw Object.assign(
      new Error('Uploaded file has been auto-cleaned by retention policy; JSON evaluation record remains.'),
      { status: 404, code: 'FILE_CLEANED' }
    );
  }

  const absPath = assertSafeUploadPath(dataService, dataService.uploadFilePath(taskId, sub.fileName));
  const stat = await fs.stat(absPath).catch(() => null);
  if (!stat) {
    throw Object.assign(new Error('Submission file missing on disk'), { status: 404 });
  }

  const ext = sub.fileName.split('.').pop().toLowerCase();
  const contentType = EXT_TO_CONTENT_TYPE[ext] || 'application/octet-stream';
  return { absPath, contentType, fileName: sub.fileName, sizeBytes: stat.size };
}
