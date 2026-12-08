import fs from "fs";
import path from "path";
import { v2 as cloudinary } from "cloudinary";
import { logger } from "../utils/logger";

const UPLOADS_DIR = path.join(__dirname, "..", "..", "uploads");

let cloudinaryConfigured = false;

/**
 * Cloudinary is optional. When the three credentials are present uploads go
 * to Cloudinary (required for multi-instance / container deployments, where a
 * local disk is not shared); otherwise we fall back to the local uploads
 * directory so development keeps working without an account.
 */
function isCloudinaryEnabled(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );
}

function ensureCloudinaryConfigured(): void {
  if (cloudinaryConfigured) return;
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  cloudinaryConfigured = true;
}

async function uploadToCloudinary(
  buffer: Buffer,
  folder: string,
  publicId?: string
): Promise<string> {
  ensureCloudinaryConfigured();

  return new Promise<string>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: `instamart/${folder}`,
        public_id: publicId,
        overwrite: true,
        resource_type: "image",
      },
      (error, result) => {
        if (error || !result) {
          reject(error || new Error("Cloudinary upload failed"));
          return;
        }
        resolve(result.secure_url);
      }
    );
    stream.end(buffer);
  });
}

export const uploadImage = async (
  buffer: Buffer,
  folder: string,
  publicId?: string
): Promise<string> => {
  if (isCloudinaryEnabled()) {
    try {
      return await uploadToCloudinary(buffer, folder, publicId);
    } catch (error) {
      logger.error("Cloudinary upload failed, falling back to local disk:", error);
    }
  }
  return uploadToLocal(buffer, folder, publicId);
};

async function uploadToLocal(
  buffer: Buffer,
  folder: string,
  publicId?: string
): Promise<string> {
  const targetDir = path.join(UPLOADS_DIR, folder);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const ext = getImageExtension(buffer);
  const filename = publicId ? `${publicId}.${ext}` : `${Date.now()}.${ext}`;
  const filePath = path.join(targetDir, filename);

  fs.writeFileSync(filePath, buffer);

  return `/uploads/${folder}/${filename}`;
}

function getImageExtension(buffer: Buffer): string {
  if (buffer[0] === 0x89 && buffer[1] === 0x50) return "png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return "jpg";
  if (buffer[0] === 0x52 && buffer[1] === 0x49) return "webp";
  return "jpg";
}

/**
 * Deletes an uploaded image. Accepts either a local `/uploads/...` path or a
 * Cloudinary public id / URL. Missing files are ignored.
 */
export const deleteImage = async (publicIdOrUrl: string): Promise<void> => {
  if (!publicIdOrUrl || publicIdOrUrl.startsWith("/uploads/")) {
    deleteLocal(publicIdOrUrl);
    return;
  }

  if (!isCloudinaryEnabled()) return;

  ensureCloudinaryConfigured();
  const publicId = toCloudinaryPublicId(publicIdOrUrl);
  if (!publicId) return;

  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  } catch (error) {
    logger.error(`Failed to delete Cloudinary image ${publicId}:`, error);
  }
};

function deleteLocal(url: string): void {
  if (!url.startsWith("/uploads/")) return;

  const relative = url.replace(/^\/uploads\//, "");
  const filePath = path.resolve(UPLOADS_DIR, relative);

  // Never delete outside the uploads directory.
  if (!filePath.startsWith(path.resolve(UPLOADS_DIR) + path.sep)) return;

  fs.promises.unlink(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") {
      logger.error(`Failed to delete local image ${filePath}:`, error);
    }
  });
}

/** Extracts `instamart/<folder>/<name>` from a Cloudinary delivery URL. */
function toCloudinaryPublicId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.endsWith("cloudinary.com")) return url;
    const marker = "/image/upload/";
    const index = parsed.pathname.indexOf(marker);
    if (index === -1) return null;
    return parsed.pathname
      .slice(index + marker.length)
      .replace(/^v\d+\//, "")
      .replace(/\.[a-z0-9]+$/i, "");
  } catch {
    return url;
  }
}
